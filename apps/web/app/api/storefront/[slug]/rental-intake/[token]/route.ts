import { and, eq, gt, isNull } from "drizzle-orm";
import { nanoid } from "nanoid";
import { NextResponse } from "next/server";

import { customerIntakeDocuments, customers, db, quickRentalRequests } from "@louez/db";
import { encryptCustomerDocument, hashCustomerIntakeToken } from "@/lib/customer-intake/security";
import { parseLicenseUploads } from "@/lib/customer-intake/license-upload";
import { getStoreBySlug } from "@/lib/storefront/get-store-by-slug";
import { getIntakeVehicleCategories } from "@/lib/fast-track/categories";


const text = (form: FormData, key: string) => String(form.get(key) ?? "").trim();

export async function POST(request: Request, context: { params: Promise<{ slug: string; token: string }> }) {
  const { slug, token } = await context.params;
  if (!/^[A-Za-z0-9_-]{40,100}$/.test(token)) return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });
  const store = await getStoreBySlug(slug);
  if (!store) return NextResponse.json({ ok: false, error: "invalid" }, { status: 404 });

  let form: FormData;
  try { form = await request.formData(); } catch { return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 }); }
  const email = text(form, "email").toLowerCase();
  const firstName = text(form, "firstName");
  const lastName = text(form, "lastName");
  const birthDate = text(form, "birthDate");
  const phone = text(form, "phone");
  const address = text(form, "address");
  const postalCode = text(form, "postalCode");
  const city = text(form, "city");
  const confirmed = text(form, "licenseConfirmation") === "yes";
  const submittedCategory = text(form, "vehicleCategory");
  let licenseUploads: Awaited<ReturnType<typeof parseLicenseUploads>>;
  try { licenseUploads = await parseLicenseUploads(form); }
  catch { return NextResponse.json({ ok: false, error: "invalidLicense" }, { status: 400 }); }
  const licenseDeferred = text(form, "licenseDeferred") === "yes";
  if (licenseUploads.status === "partial" || licenseUploads.status === "invalid") {
    return NextResponse.json({ ok: false, error: "invalidLicense" }, { status: 400 });
  }
  if (licenseUploads.status === "none" && !licenseDeferred) {
    return NextResponse.json({ ok: false, error: "licenseRequired" }, { status: 400 });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !firstName || !lastName || !phone || !address || !postalCode || !city || !/^\d{4}-\d{2}-\d{2}$/.test(birthDate) || !confirmed) {
    return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });
  }
  const rows = await db.select({ requestId: quickRentalRequests.id, customerId: quickRentalRequests.customerId, endDate: quickRentalRequests.endDate, vehicleCategory: quickRentalRequests.vehicleCategory })
    .from(quickRentalRequests)
    .where(and(eq(quickRentalRequests.storeId, store.id), eq(quickRentalRequests.customerIntakeTokenHash, hashCustomerIntakeToken(token)), eq(quickRentalRequests.status, "active"), gt(quickRentalRequests.customerIntakeTokenExpiresAt, new Date()), isNull(quickRentalRequests.customerIntakeSubmittedAt))).limit(1);
  const found = rows[0];
  if (!found) return NextResponse.json({ ok: false, error: "expired" }, { status: 410 });
  // Elvis (elvis.9): die Kategorie gegen die Kategorien des Ladens (plus die der Anfrage) pruefen,
  // nicht gegen eine feste Liste. Ohne Kategorie in der Anfrage («Fahrzeug nach Absprache»)
  // bleibt sie leer, wenn der Kunde keine waehlt.
  let vehicleCategory: string | null;
  if (!submittedCategory) {
    if (found.vehicleCategory) return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });
    vehicleCategory = null;
  } else {
    const allowed = new Set(await getIntakeVehicleCategories(store.id));
    if (found.vehicleCategory) allowed.add(found.vehicleCategory);
    if (!allowed.has(submittedCategory)) return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });
    vehicleCategory = submittedCategory;
  }

  const existingCustomer = found.customerId
    ? await db.query.customers.findFirst({ where: and(eq(customers.id, found.customerId), eq(customers.storeId, store.id)) })
    : await db.query.customers.findFirst({ where: and(eq(customers.storeId, store.id), eq(customers.email, email)) });
  const customerId = existingCustomer?.id ?? nanoid();
  if (found.customerId && (!existingCustomer || existingCustomer.email.toLowerCase() !== email)) {
    return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });
  }

  const encryptedLicense = licenseUploads.status === "complete" ? { front: encryptCustomerDocument(licenseUploads.front.data), back: encryptCustomerDocument(licenseUploads.back.data) } : null;
  const deleteAfter = new Date(found.endDate.getTime() + 56 * 24 * 60 * 60 * 1000);
  const now = new Date();

  try {
    const saved = await db.transaction(async (tx) => {
      const contact = { firstName, lastName, email, birthDate, phone, address, postalCode, city };
      const [claimed] = await tx.update(quickRentalRequests).set({
        customerId, submittedContact: contact, vehicleCategory, driverLicenseDeferred: licenseUploads.status === "none",
        customerIntakeSubmittedAt: now, customerIntakeTokenHash: null, customerIntakeTokenExpiresAt: null,
      }).where(and(
        eq(quickRentalRequests.id, found.requestId), eq(quickRentalRequests.storeId, store.id),
        eq(quickRentalRequests.customerIntakeTokenHash, hashCustomerIntakeToken(token)),
        eq(quickRentalRequests.status, "active"), gt(quickRentalRequests.customerIntakeTokenExpiresAt, now),
        isNull(quickRentalRequests.customerIntakeSubmittedAt),
      ));
      if (!claimed.affectedRows) return false;
      if (!existingCustomer) {
        await tx.insert(customers).values({ id: customerId, storeId: store.id, country: "CH", ...contact, updatedAt: now });
      }
      if (licenseUploads.status === "complete" && encryptedLicense) {
        await tx.insert(customerIntakeDocuments).values({
          id: nanoid(), storeId: store.id, customerId, quickRentalRequestId: found.requestId,
          frontEncrypted: encryptedLicense.front.encrypted, frontIv: encryptedLicense.front.iv, frontType: licenseUploads.front.file.type,
          backEncrypted: encryptedLicense.back.encrypted, backIv: encryptedLicense.back.iv, backType: licenseUploads.back.file.type, deleteAfter,
        });
      }
      return true;
    });
    if (!saved) return NextResponse.json({ ok: false, error: "expired" }, { status: 410 });
    return NextResponse.json({ ok: true, licenseDeferred: licenseUploads.status === "none" });
  } catch {
    return NextResponse.json({ ok: false, error: "saveFailed" }, { status: 500 });
  }
}
