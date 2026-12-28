import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { customerContactSchema } from "@louez/validations";
import { customerIntakeDocuments, customers, db, quickRentalRequests, categories, stores } from "@louez/db";
import { encryptCustomerDocument } from "@/lib/customer-intake/security";
import { parseLicenseUploads } from "@/lib/customer-intake/license-upload";
import { getStoreBySlug } from "@/lib/storefront/get-store-by-slug";

const rentalRequestAddressSchema = customerContactSchema.pick({ address: true, postalCode: true, city: true });

const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 10;
const MAX_RATE_LIMIT_BUCKETS = 20_000;
const requestAttempts = new Map<string, number[]>();

// Nur ein ausdruecklich konfigurierter Proxy darf den Besucher benennen.
// Ohne TRUSTED_PROXY ist jede Kopfzeile frei setzbar und als Schluessel der
// Mengenbegrenzung wertlos: dann faellt die Begrenzung bewusst auf einen
// gemeinsamen Eimer zurueck (streng) statt umgehbar zu werden.
const trustsProxyHeaders = (): boolean => {
  const wert = process.env.TRUSTED_PROXY?.trim().toLowerCase() ?? "";
  return wert !== "" && wert !== "off" && wert !== "false" && wert !== "0";
};

let proxyHinweisGezeigt = false;

const clientAddress = (request: Request): string | undefined => {
  if (!trustsProxyHeaders()) {
    if (!proxyHinweisGezeigt) {
      proxyHinweisGezeigt = true;
      console.warn(
        "[rental-request] TRUSTED_PROXY ist nicht gesetzt: die Mengenbegrenzung " +
          "arbeitet ohne Besucherkennung (ein gemeinsamer Eimer je Store).",
      );
    }
    return undefined;
  }
  // Der vertrauenswuerdige Proxy setzt X-Real-IP verbindlich (Caddy:
  // header_up X-Real-IP {remote_host}). Bei X-Forwarded-For haengt er die
  // echte Gegenstelle hinten an - vom Aufrufer mitgeschickte Werte stehen
  // davor, deshalb zaehlt das letzte Element, nicht das erste.
  const real = request.headers.get("x-real-ip")?.trim();
  if (real) return real.slice(0, 128);
  const kette = request.headers.get("x-forwarded-for");
  const letzte = kette?.split(",").at(-1)?.trim();
  return letzte ? letzte.slice(0, 128) : undefined;
};

const isRateLimited = (request: Request, storeId: string): boolean => {
  const address = clientAddress(request);
  const key = storeId + ":" + (address || "unknown");
  const now = Date.now();
  const recent = (requestAttempts.get(key) ?? []).filter(
    (timestamp) => now - timestamp < RATE_LIMIT_WINDOW_MS,
  );

  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    requestAttempts.set(key, recent);
    return true;
  }

  if (!requestAttempts.has(key) && requestAttempts.size >= MAX_RATE_LIMIT_BUCKETS) {
    for (const [bucket, timestamps] of requestAttempts) {
      if (timestamps.every((timestamp) => now - timestamp >= RATE_LIMIT_WINDOW_MS)) {
        requestAttempts.delete(bucket);
      }
    }
    if (requestAttempts.size >= MAX_RATE_LIMIT_BUCKETS) return true;
  }

  recent.push(now);
  requestAttempts.set(key, recent);
  return false;
};

const value = (form: FormData, key: string) => String(form.get(key) ?? "").trim();
const reject = (storeId: string | null, code: string, status: number, fields?: string[]) => {
  const safeFields = fields?.filter((field) => /^[a-zA-Z]+$/.test(field));
  console.warn("[rental-request] request rejected", {
    storeId,
    code,
    ...(safeFields?.length ? { fields: safeFields } : {}),
  });
  return Response.json({ ok: false, code, ...(safeFields?.length ? { fields: safeFields } : {}) }, { status });
};
export async function POST(request: Request, context: { params: Promise<{ slug: string }> }) {
  const { slug } = await context.params;
  const store = await getStoreBySlug(slug);
  if (!store) return reject(null, "store_not_found", 404);
  const storeOwner = await db.query.stores.findFirst({ where: eq(stores.id, store.id), columns: { userId: true } });
  if (!storeOwner) return reject(store.id, "store_owner_missing", 404);
  const origin = request.headers.get("origin");
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const requestHost = forwardedHost || request.headers.get("host") || new URL(request.url).host;
  if (origin) {
    try {
      if (new URL(origin).host.toLowerCase() !== requestHost.toLowerCase()) {
        return reject(store.id, "origin_mismatch", 403);
      }
    } catch {
      return reject(store.id, "invalid_origin", 403);
    }
  }
  let form: FormData;
  try { form = await request.formData(); } catch { return reject(store.id, "invalid_form", 400); }
  if (value(form, "website")) return Response.json({ ok: true });
  if (isRateLimited(request, store.id)) return reject(store.id, "rate_limited", 429);
  let licenseUploads: Awaited<ReturnType<typeof parseLicenseUploads>>;
  try {
    licenseUploads = await parseLicenseUploads(form);
  } catch {
    return reject(store.id, "invalid_license", 400);
  }
  const licenseDeferred = value(form, "licenseDeferred") === "yes";
  if (licenseUploads.status === "partial" || licenseUploads.status === "invalid") {
    return reject(store.id, "invalid_license", 400);
  }
  if (licenseUploads.status === "none" && !licenseDeferred) {
    return reject(store.id, "license_required", 400);
  }
  if (value(form, "licenseConfirmation") !== "yes") {
    return reject(store.id, "license_confirmation_required", 400);
  }

  const categoryId = value(form, "categoryId");
  const firstName = value(form, "firstName");
  const lastName = value(form, "lastName");
  const email = value(form, "email").toLowerCase();
  const phone = value(form, "phone");
  const startDate = new Date(value(form, "startDate"));
  const endDate = new Date(value(form, "endDate"));
  const address = rentalRequestAddressSchema.safeParse({
    address: value(form, "address"),
    postalCode: value(form, "postalCode"),
    city: value(form, "city"),
  });
  const invalidFields: string[] = [];
  if (!address.success) {
    invalidFields.push(...address.error.issues.map((issue) => String(issue.path[0])));
  }
  if (!categoryId) invalidFields.push("categoryId");
  if (!firstName) invalidFields.push("firstName");
  if (!lastName) invalidFields.push("lastName");
  if (!phone) invalidFields.push("phone");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) invalidFields.push("email");
  if (!Number.isFinite(startDate.getTime())) invalidFields.push("startDate");
  if (!Number.isFinite(endDate.getTime()) || (Number.isFinite(startDate.getTime()) && endDate <= startDate)) invalidFields.push("endDate");
  if (!address.success || invalidFields.length) return reject(store.id, "invalid_data", 400, invalidFields);
  const category = await db.query.categories.findFirst({ where: and(eq(categories.id, categoryId), eq(categories.storeId, store.id)) });
  if (!category) return reject(store.id, "invalid_category", 400);
  const id = nanoid();
  const encryptedLicense =
    licenseUploads.status === "complete"
      ? {
          front: encryptCustomerDocument(licenseUploads.front.data),
          back: encryptCustomerDocument(licenseUploads.back.data),
        }
      : null;
  const deleteAfter = new Date(endDate.getTime() + 56 * 24 * 60 * 60 * 1000);
  try {
    await db.transaction(async (tx) => {
      // SICHERHEIT (pixmatic, 29.11.2026): Diese Route ist oeffentlich -- kein Login, kein
      // Token. Vorher wurde eine Anfrage ueber die frei waehlbare E-Mail-Adresse an einen
      // BESTEHENDEN Kunden gebunden und die hochgeladenen Ausweisbilder unter dessen
      // Kundennummer abgelegt. Damit konnte jeder, der die Adresse eines echten Kunden
      // kennt, gefaelschte "Fuehrerausweise" in dessen Akte legen; im Fast-Track sahen sie
      // echt aus. Jetzt gilt: trifft die Adresse einen bestehenden Kunden, wird die Anfrage
      // OHNE Kundenzuordnung und OHNE Bilder gespeichert. Die Zuordnung macht ein
      // Mitarbeiter im Fast-Track, der die Angaben ohnehin bestaetigen muss
      // (convertFastTrackRequest verlangt contactReviewed).
      const existing = await tx.query.customers.findFirst({ where: and(eq(customers.storeId, store.id), eq(customers.email, email)) });
      const istBestandskunde = Boolean(existing);
      const customerId = istBestandskunde ? null : nanoid();
      const now = new Date();
      const contact = { firstName, lastName, email, phone, ...address.data };
      if (!istBestandskunde && customerId) {
        await tx.insert(customers).values({ id: customerId, storeId: store.id, country: "CH", ...contact });
      }
      await tx.insert(quickRentalRequests).values({
        id,
        storeId: store.id,
        customerId,
        productId: null,
        vehicleCategory: category.name,
        createdByUserId: storeOwner.userId,
        startDate,
        endDate,
        customerIntakeSubmittedAt: now,
        submittedContact: contact,
        driverLicenseDeferred: licenseUploads.status === "none" || istBestandskunde,
        status: "active",
      });
      // Bilder nur speichern, wenn ein NEUER Kunde angelegt wurde. Bei einem bestehenden
      // Kunden werden sie verworfen -- siehe Begruendung oben.
      if (licenseUploads.status === "complete" && encryptedLicense && customerId && !istBestandskunde) {
        await tx.insert(customerIntakeDocuments).values({
          id: nanoid(),
          storeId: store.id,
          customerId,
          quickRentalRequestId: id,
          frontEncrypted: encryptedLicense.front.encrypted,
          frontIv: encryptedLicense.front.iv,
          frontType: licenseUploads.front.file.type,
          backEncrypted: encryptedLicense.back.encrypted,
          backIv: encryptedLicense.back.iv,
          backType: licenseUploads.back.file.type,
          deleteAfter,
        });
      }
    });
    console.info("[rental-request] request saved", { storeId: store.id });
    return Response.json({ ok: true });
  } catch (error) {
    const details = typeof error === "object" && error !== null
      ? {
          errorCode: "code" in error ? String(error.code) : "unknown",
          sqlState: "sqlState" in error ? String(error.sqlState) : undefined,
          constraint: "constraint" in error ? String(error.constraint) : undefined,
        }
      : { errorCode: "unknown" };
    console.error("[rental-request] submission failed", { storeId: store.id, ...details });
    return Response.json({ ok: false, code: "submission_failed" }, { status: 500 });
  }
}
