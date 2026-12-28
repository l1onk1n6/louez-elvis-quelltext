import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { pathToFileURL } from "node:url";

import { eq } from "drizzle-orm";

import { createTestDatabase, skipWithoutTestDatabase, type TestDatabase } from "@louez/db/testing";

// Elvis (elvis.9, Stefan 23.12.2026): «Link erstellen» legt immer eine Anfragezeile mit Token an
// und gibt /rental-intake/<token> aus -- Kategorie, Zeitraum und Kunde optional. Die Kundenseite
// nimmt die Angaben auch ohne Kategorie entgegen; die Kategorie wird gegen die des Ladens geprueft.

process.env.AUTH_SECRET ||= "fast-track-link-test-secret";
process.env.SKIP_ENV_VALIDATION ||= "true";

const STORE = "ftl_store_a_00000001";
const OTHER_STORE = "ftl_store_b_00000001";
const USER = "ftl_user_a_000000001";
const shared: { role: string; license: "none" | "complete" } = { role: "owner", license: "none" };
Reflect.set(globalThis, "__louezFastTrackLink", shared);

const directory = mkdtempSync(join(tmpdir(), "louez-fast-track-link-"));
after(() => rmSync(directory, { recursive: true }));
const stub = (name: string, source: string) => {
  const path = join(directory, name);
  writeFileSync(path, source);
  return pathToFileURL(path).href;
};
const stubs: Record<string, string> = {
  "@/lib/store-context": stub(
    "store-context.mjs",
    `const shared = globalThis.__louezFastTrackLink;
export const getCurrentStore = async () => ({ id: ${JSON.stringify(STORE)}, userId: ${JSON.stringify(USER)}, role: shared.role, settings: { timezone: "Europe/Zurich" } });
export const hasPermission = (role, permission) => role !== "nowrite" || permission === "read";`,
  ),
  "@/lib/auth": stub(
    "auth.mjs",
    `export const auth = async () => ({ user: { id: ${JSON.stringify(USER)}, name: "Elvis" } });`,
  ),
  "next/cache": stub("next-cache.mjs", "export const revalidatePath = () => undefined;"),
  "@/lib/storefront-url": stub(
    "storefront-url.mjs",
    `export const getStorefrontUrl = (slug, path) => "https://buchung.example.test" + path;`,
  ),
  "../reservations/actions": stub(
    "reservations-actions.mjs",
    `export const createManualReservation = async () => ({ success: true, reservationId: "ftl_reservation_x" });`,
  ),
  "@/lib/storefront/get-store-by-slug": stub(
    "get-store-by-slug.mjs",
    `export const getStoreBySlug = async (slug) => slug === "ftl-store" ? { id: ${JSON.stringify(STORE)}, slug } : null;`,
  ),
  "@/lib/customer-intake/license-upload": stub(
    "license-upload.mjs",
    `export const parseLicenseUploads = async () => ({ status: globalThis.__louezFastTrackLink.license });`,
  ),
};
Reflect.get(
  nodeModule,
  "registerHooks",
)({
  resolve(specifier: string, context: unknown, next: (s: string, c: unknown) => unknown) {
    if (specifier === "server-only") return { url: "node:module", shortCircuit: true };
    const url = stubs[specifier];
    return url ? { url, shortCircuit: true } : next(specifier, context);
  },
});

const sha = (token: string) => createHash("sha256").update(token).digest("hex");

describe(
  "«Kundendaten anfordern»: Link mit Token (database)",
  { skip: skipWithoutTestDatabase() },
  () => {
    let database: TestDatabase;
    let louezDb: typeof import("@louez/db");
    let actions: typeof import("./actions");
    let route: typeof import("../../../api/storefront/[slug]/rental-intake/[token]/route");

    before(async () => {
      database = await createTestDatabase("fast_track_link");
      louezDb = await import("@louez/db");
      actions = await import("./actions");
      route = await import("../../../api/storefront/[slug]/rental-intake/[token]/route");
      await louezDb.db
        .insert(louezDb.users)
        .values({ id: USER, email: "owner@ftl.test", name: "Elvis" });
      await louezDb.db.insert(louezDb.stores).values([
        { id: STORE, userId: USER, name: "Elvis", slug: "ftl-store" },
        { id: OTHER_STORE, userId: USER, name: "Other", slug: "ftl-other" },
      ]);
      // Kategorien wie live: Transporter Mittel und Bus mit Fahrzeug, Transport (Dienstleistung), eine ohne Fahrzeug.
      const cats = [
        ["ftl_cat_transp_mittel", "Transporter Mittel", 1],
        ["ftl_cat_bus_9_sitzer1", "Bus 9 Sitzer", 2],
        ["ftl_cat_transport_000", "Transport", 3],
        ["ftl_cat_leer_00000001", "Leere Kategorie", 4],
      ] as const;
      for (const [id, name, order] of cats) {
        await louezDb.db.insert(louezDb.categories).values({ id, storeId: STORE, name, order });
      }
      for (const [i, categoryId] of [
        "ftl_cat_transp_mittel",
        "ftl_cat_bus_9_sitzer1",
        "ftl_cat_transport_000",
      ].entries()) {
        await louezDb.db.insert(louezDb.products).values({
          id: `ftl_product_00000000${i}`,
          storeId: STORE,
          categoryId,
          name: `Fahrzeug ${i}`,
          price: "100.00",
          pricingMode: "day",
          status: "active",
        });
      }
      await louezDb.db.insert(louezDb.customers).values([
        {
          id: "ftl_customer_00000001",
          storeId: STORE,
          email: "giulio@ftl.test",
          firstName: "Giulio",
          lastName: "Test",
        },
        {
          id: "ftl_customer_other_01",
          storeId: OTHER_STORE,
          email: "fremd@ftl.test",
          firstName: "Fremd",
          lastName: "Kunde",
        },
      ]);
    });

    after(async () => {
      await louezDb?.db.$client.end();
      await database?.drop();
    });

    beforeEach(() => {
      shared.role = "owner";
      shared.license = "none";
    });

    const row = async (id: string) =>
      (
        await louezDb.db
          .select()
          .from(louezDb.quickRentalRequests)
          .where(eq(louezDb.quickRentalRequests.id, id))
      )[0]!;
    const tokenOf = (url: string) => decodeURIComponent(url.split("/rental-intake/")[1] ?? "");

    async function submit(url: string, fields: Record<string, string>) {
      const token = tokenOf(url);
      const form = new FormData();
      const base = {
        firstName: "Giulio",
        lastName: "Test",
        email: "giulio@ftl.test",
        birthDate: "1990-01-02",
        phone: "+41790000000",
        address: "Teststrasse 1",
        postalCode: "9000",
        city: "St. Gallen",
        licenseConfirmation: "yes",
        licenseDeferred: "yes",
      };
      for (const [k, v] of Object.entries({ ...base, ...fields })) form.set(k, v);
      const response = await route.POST(
        new Request("https://x.test/api", { method: "POST", body: form }),
        {
          params: Promise.resolve({ slug: "ftl-store", token }),
        },
      );
      return {
        status: response.status,
        body: (await response.json()) as { ok?: boolean; error?: string },
      };
    }

    test("Gutfall: nothing chosen -- a row with token, open period, link /rental-intake/<token>", async () => {
      const result = await actions.createFastTrackRequest({});
      assert.ok("success" in result);
      assert.match(
        result.intakeUrl,
        /^https:\/\/buchung\.example\.test\/rental-intake\/[A-Za-z0-9_-]{43}$/,
      );
      assert.doesNotMatch(result.intakeUrl, /rental-request/);
      const saved = await row(result.id);
      assert.equal(saved.customerIntakeTokenHash, sha(tokenOf(result.intakeUrl)));
      assert.equal(saved.vehicleCategory, null);
      assert.equal(saved.customerId, null);
      assert.equal(saved.status, "active");
      assert.equal(saved.startDate.getTime(), saved.endDate.getTime(), "open period = length zero");
      const days = (saved.customerIntakeTokenExpiresAt!.getTime() - Date.now()) / 86_400_000;
      assert.ok(
        days > 13.99 && days < 14.001,
        `expires in 14 days (${days}; the database keeps whole seconds)`,
      );
    });

    test("Gutfall: category, period and customer prefilled are kept", async () => {
      const result = await actions.createFastTrackRequest({
        vehicleCategory: "Bus 9 Sitzer",
        startDate: "2031-05-10T07:00:00.000Z",
        endDate: "2031-05-12T07:00:00.000Z",
        customerId: "ftl_customer_00000001",
      });
      assert.ok("success" in result);
      const saved = await row(result.id);
      assert.equal(saved.vehicleCategory, "Bus 9 Sitzer");
      assert.equal(saved.customerId, "ftl_customer_00000001");
      assert.equal(saved.startDate.toISOString(), "2031-05-10T07:00:00.000Z");
    });

    test("Schlechtfall: half a period, end before start, unknown category, another store's customer, no write right", async () => {
      const before = (await louezDb.db.select().from(louezDb.quickRentalRequests)).length;
      assert.deepEqual(
        await actions.createFastTrackRequest({ startDate: "2031-05-10T07:00:00.000Z" }),
        { error: "invalidPeriod" },
      );
      assert.deepEqual(
        await actions.createFastTrackRequest({
          startDate: "2031-05-12T07:00:00.000Z",
          endDate: "2031-05-10T07:00:00.000Z",
        }),
        { error: "invalidPeriod" },
      );
      assert.deepEqual(await actions.createFastTrackRequest({ vehicleCategory: "Kleinbus" }), {
        error: "invalidCategory",
      });
      assert.deepEqual(
        await actions.createFastTrackRequest({ customerId: "ftl_customer_other_01" }),
        { error: "customerNotFound" },
      );
      shared.role = "nowrite";
      assert.deepEqual(await actions.createFastTrackRequest({}), { error: "unauthorized" });
      assert.equal(
        (await louezDb.db.select().from(louezDb.quickRentalRequests)).length,
        before,
        "no row written",
      );
    });

    test("open period: vehicle assignment and takeover wait for it; once set, they go on", async () => {
      const created = await actions.createFastTrackRequest({});
      assert.ok("success" in created);
      assert.deepEqual(await actions.assignFastTrackProduct(created.id, "ftl_product_000000000"), {
        error: "periodRequired",
      });
      assert.deepEqual(
        await actions.setFastTrackPeriod(
          created.id,
          "2031-06-02T07:00:00.000Z",
          "2031-06-01T07:00:00.000Z",
        ),
        {
          error: "invalidPeriod",
        },
      );
      assert.deepEqual(
        await actions.setFastTrackPeriod(
          created.id,
          "2031-06-01T07:00:00.000Z",
          "2031-06-03T07:00:00.000Z",
        ),
        {
          success: true,
        },
      );
      assert.deepEqual(await actions.assignFastTrackProduct(created.id, "ftl_product_000000000"), {
        success: true,
      });
      // Ohne angefragte Kategorie gilt der Preis des gewaehlten Fahrzeugs: kein Up-/Downgrade.
      const comparison = await actions.getFastTrackPriceComparison(
        created.id,
        "ftl_product_000000001",
      );
      assert.ok("kind" in comparison);
      assert.equal(comparison.kind, "same");
    });

    test("Gutfall: the customer submits without a category (vehicle open) -- customer and contact saved, token spent", async () => {
      const created = await actions.createFastTrackRequest({});
      assert.ok("success" in created);
      const result = await submit(created.intakeUrl, { email: "neu@ftl.test" });
      assert.deepEqual(result, { status: 200, body: { ok: true, licenseDeferred: true } });
      const saved = await row(created.id);
      assert.equal(saved.vehicleCategory, null);
      assert.ok(saved.customerIntakeSubmittedAt instanceof Date);
      assert.equal(saved.customerIntakeTokenHash, null);
      assert.equal(saved.driverLicenseDeferred, true);
      assert.equal(saved.submittedContact?.email, "neu@ftl.test");
      const [customer] = await louezDb.db
        .select()
        .from(louezDb.customers)
        .where(eq(louezDb.customers.id, saved.customerId!));
      assert.equal(customer!.email, "neu@ftl.test");
      // the same link again: spent
      assert.equal((await submit(created.intakeUrl, { email: "neu@ftl.test" })).status, 410);
    });

    test("Gutfall: a store category the old fixed list refused («Transporter Mittel») is accepted", async () => {
      const created = await actions.createFastTrackRequest({ vehicleCategory: "Bus 9 Sitzer" });
      assert.ok("success" in created);
      const result = await submit(created.intakeUrl, {
        email: "bus@ftl.test",
        vehicleCategory: "Transporter Mittel",
      });
      assert.equal(result.status, 200);
      assert.equal((await row(created.id)).vehicleCategory, "Transporter Mittel");
    });

    test("Schlechtfall: unknown or service category, missing category where one was asked, forged token", async () => {
      const created = await actions.createFastTrackRequest({ vehicleCategory: "Bus 9 Sitzer" });
      assert.ok("success" in created);
      for (const vehicleCategory of ["Kleinbus", "Transport", "Leere Kategorie", ""]) {
        const result = await submit(created.intakeUrl, { email: "x@ftl.test", vehicleCategory });
        assert.equal(result.status, 400, vehicleCategory);
      }
      assert.equal((await row(created.id)).customerIntakeSubmittedAt, null, "nothing saved");
      const forged = created.intakeUrl.slice(0, -1) + (created.intakeUrl.endsWith("A") ? "B" : "A");
      assert.equal(
        (await submit(forged, { email: "x@ftl.test", vehicleCategory: "Bus 9 Sitzer" })).status,
        410,
      );
    });
  },
);
