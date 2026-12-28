import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { eq } from "drizzle-orm";

import { createTestDatabase, skipWithoutTestDatabase, type TestDatabase } from "@louez/db/testing";

// Elvis (elvis.4, Stefan 23.12.2026: «mach das zum Pflichtfeld»): ein Protokoll
// fuer ein Fahrzeug mit Tacho (Personenwagen, Bus, Transporter) wird ohne
// Kilometerstand weder abgeschlossen noch unterschrieben. Anlass: Buchung
// 2026-0041 (VW T6, Kategorie "Bus 9 Sitzer") hatte in beiden Protokollen keinen
// Stand, weil bis elvis.3 nur Auto/Transporter galten. Anhaenger (kein Tacho)
// und Positionen ohne erkennbare Fahrzeugkategorie bleiben ohne Pflicht.

const STORE = "okm_store_a_00000001";
const USER = "okm_user_a_000000001";
const CUSTOMER = "okm_customer_a_00001";
const SIGNATURE = `data:image/png;base64,${"iVBORw0KGgo".padEnd(400, "A")}`;

const shared: {
  contracts: { reservationId: string; regenerate?: boolean }[];
  errors: unknown[];
  invoices: { paymentId: string; options: unknown }[];
} = { contracts: [], errors: [], invoices: [] };
Reflect.set(globalThis, "__louezInspectionOdometer", shared);

const directory = mkdtempSync(join(tmpdir(), "louez-inspection-odometer-"));
after(() => rmSync(directory, { recursive: true }));
const stub = (name: string, source: string) => {
  const path = join(directory, name);
  writeFileSync(path, source);
  return pathToFileURL(path).href;
};
const stubs: Record<string, string> = {
  "@/lib/storage/files": stub("files.mjs", "export const getImageFiles = () => ({});"),
  "@/lib/evlog": stub(
    "evlog.mjs",
    `const shared = globalThis.__louezInspectionOdometer;
export const log = { warn: () => {}, info: () => {}, error: (...args) => shared.errors.push(args) };`,
  ),
  "@/lib/store-context": stub(
    "store-context.mjs",
    `export const getCurrentStore = async () => ({ id: ${JSON.stringify(STORE)}, userId: ${JSON.stringify(USER)} });
export const getCurrentUserId = async () => ${JSON.stringify(USER)};`,
  ),
  "next/cache": stub("next-cache.mjs", "export const revalidatePath = () => undefined;"),
  "next/headers": stub(
    "next-headers.mjs",
    `export const headers = async () => new Headers({ "x-forwarded-for": "198.51.100.7" });`,
  ),
  "@/lib/pdf/generate": stub(
    "generate.mjs",
    `const shared = globalThis.__louezInspectionOdometer;
export const generateContract = async (options) => { shared.contracts.push(options); };`,
  ),
  "@/lib/product-analytics/analytics": stub(
    "analytics.mjs",
    "export const captureReservationActionSucceeded = async () => {};",
  ),
  "@/lib/test-reservations/lifecycle": stub(
    "lifecycle.mjs",
    "export const captureTestInspection = async () => {};",
  ),
  // elvis.19: die Zusatzrechnung nach der Rueckgabe (return-charges) -- hier nur mitgezaehlt.
  "@/lib/invoicing/service": stub(
    "invoicing.mjs",
    `const shared = globalThis.__louezInspectionOdometer;
export const generateInvoiceForPayment = async (paymentId, options) => { shared.invoices.push({ paymentId, options }); return { status: "skipped", reason: "test" }; };`,
  ),
  "@/lib/invoicing/mileage-invoice-email": stub(
    "mileage-mail.mjs",
    "export const sendMileageInvoiceEmail = async () => ({ sent: false });",
  ),
};
// Its real path, where pnpm puts its own dependencies beside it (as inspection-photo-files).
const FILES_SDK = pathToFileURL(
  `${realpathSync(fileURLToPath(new URL("../../../../../../node_modules/files-sdk", import.meta.url)))}/dist/`,
);
Reflect.get(
  nodeModule,
  "registerHooks",
)({
  resolve(
    specifier: string,
    context: unknown,
    next: (specifier: string, context: unknown) => unknown,
  ) {
    if (specifier === "server-only") return { url: "node:module", shortCircuit: true };
    // files-sdk exports ESM only, through an "import" condition the test's require misses.
    if (specifier === "files-sdk" || specifier.startsWith("files-sdk/")) {
      const entry = specifier === "files-sdk" ? "index.js" : `${specifier.slice(10)}/index.js`;
      return { url: new URL(entry, FILES_SDK).href, shortCircuit: true };
    }
    const url = stubs[specifier];
    return url ? { url, shortCircuit: true } : next(specifier, context);
  },
});

describe(
  "a vehicle protocol needs an odometer reading (database)",
  {
    skip: skipWithoutTestDatabase(),
  },
  () => {
    let database: TestDatabase;
    let louezDb: typeof import("@louez/db");
    let actions: typeof import("./actions");
    let counter = 0;

    before(async () => {
      database = await createTestDatabase("inspection_odometer_required");
      louezDb = await import("@louez/db");
      actions = await import("./actions");
      await louezDb.db.insert(louezDb.users).values({ id: USER, email: "owner@okm.test" });
      await louezDb.db
        .insert(louezDb.stores)
        .values({ id: STORE, userId: USER, name: "Elvis", slug: "okm-store" });
      await louezDb.db.insert(louezDb.customers).values({
        id: CUSTOMER,
        storeId: STORE,
        email: "ada@okm.test",
        firstName: "Ada",
        lastName: "Lovelace",
      });
    });

    after(async () => {
      await louezDb?.db.$client.end();
      await database?.drop();
    });

    beforeEach(() => {
      shared.contracts.length = 0;
      shared.errors.length = 0;
      shared.invoices.length = 0;
    });

    /** A reservation of one product in `category` (null: no category), and its inspection(s). */
    async function seed(options: {
      category: string | null;
      type: "departure" | "return";
      status: "draft" | "completed";
      odometerKm?: number | null;
      departureOdometerKm?: number;
    }) {
      counter += 1;
      const n = String(counter).padStart(4, "0");
      const reservationId = `okm_reservation_${n}`;
      const productId = `okm_product_00000${n}`;
      const inspectionId = `okm_inspection_0${n}`;
      let categoryId: string | null = null;
      if (options.category !== null) {
        categoryId = `okm_category_0000${n}`;
        await louezDb.db
          .insert(louezDb.categories)
          .values({ id: categoryId, storeId: STORE, name: options.category });
      }
      await louezDb.db.insert(louezDb.products).values({
        id: productId,
        storeId: STORE,
        categoryId,
        name: `Fahrzeug ${n}`,
        price: "10.00",
        pricingMode: "day",
      });
      await louezDb.db.insert(louezDb.reservations).values({
        id: reservationId,
        storeId: STORE,
        customerId: CUSTOMER,
        number: `okm-${counter}`,
        status: "ongoing",
        startDate: new Date("2031-05-10T09:00:00.000Z"),
        endDate: new Date("2031-05-12T09:00:00.000Z"),
        subtotalAmount: "10.00",
        depositAmount: "0.00",
        totalAmount: "10.00",
      });
      await louezDb.db.insert(louezDb.reservationItems).values({
        id: `okm_res_item_0000${n}`,
        reservationId,
        productId,
        quantity: 1,
        unitPrice: "10.00",
        depositPerUnit: "0.00",
        totalPrice: "10.00",
        productSnapshot: { name: `Fahrzeug ${n}`, description: null, images: [] },
      });
      if (options.departureOdometerKm !== undefined) {
        await louezDb.db.insert(louezDb.inspections).values({
          id: `okm_departure_00${n}`,
          storeId: STORE,
          reservationId,
          type: "departure",
          status: "signed",
          odometerKm: options.departureOdometerKm,
        });
      }
      await louezDb.db.insert(louezDb.inspections).values({
        id: inspectionId,
        storeId: STORE,
        reservationId,
        type: options.type,
        status: options.status,
        odometerKm: options.odometerKm ?? null,
      });
      return { reservationId, inspectionId };
    }

    async function readInspection(inspectionId: string) {
      const [row] = await louezDb.db
        .select({
          status: louezDb.inspections.status,
          signedAt: louezDb.inspections.signedAt,
          odometerKm: louezDb.inspections.odometerKm,
        })
        .from(louezDb.inspections)
        .where(eq(louezDb.inspections.id, inspectionId));
      return row!;
    }

    async function activities(reservationId: string) {
      return louezDb.db
        .select({ type: louezDb.reservationActivity.activityType })
        .from(louezDb.reservationActivity)
        .where(eq(louezDb.reservationActivity.reservationId, reservationId));
    }

    const complete = (inspectionId: string, odometerKm?: number | null) =>
      actions.completeInspection(inspectionId, {
        hasDamage: false,
        estimatedDamageCost: null,
        ...(odometerKm === undefined ? {} : { odometerKm }),
      });

    // --- completeInspection: the gate comes before every other check. A protocol
    // already completed answers inspectionAlreadyCompleted right after the gate,
    // so that answer proves the reading was accepted, and nothing is written.

    for (const [category, type] of [
      ["Bus 9 Sitzer", "departure"],
      ["Bus 9 Sitzer", "return"],
      ["Kombi", "departure"],
      ["Transporter Mittel", "return"],
    ] as const) {
      test(`Schlechtfall: ${category} ${type} without a reading is refused`, async () => {
        const { reservationId, inspectionId } = await seed({ category, type, status: "draft" });
        assert.deepEqual(await complete(inspectionId), { error: "errors.odometerRequired" });
        assert.deepEqual(await complete(inspectionId, null), { error: "errors.odometerRequired" });
        const row = await readInspection(inspectionId);
        assert.equal(row.status, "draft");
        assert.equal(row.odometerKm, null);
        assert.deepEqual(await activities(reservationId), []);
      });
    }

    test("Gutfall: a bus with a reading passes the gate", async () => {
      const { inspectionId } = await seed({
        category: "Bus 9 Sitzer",
        type: "departure",
        status: "completed",
      });
      assert.deepEqual(await complete(inspectionId, 182_400), {
        error: "errors.inspectionAlreadyCompleted",
      });
    });

    test("Gutfall: a bus return at or above its pickup reading passes the gate", async () => {
      const { inspectionId } = await seed({
        category: "Bus 9 Sitzer",
        type: "return",
        status: "completed",
        departureOdometerKm: 182_400,
      });
      assert.deepEqual(await complete(inspectionId, 182_400), {
        error: "errors.inspectionAlreadyCompleted",
      });
    });

    test("Schlechtfall: a bus return below its pickup reading stays refused", async () => {
      const { inspectionId } = await seed({
        category: "Bus 9 Sitzer",
        type: "return",
        status: "draft",
        departureOdometerKm: 182_400,
      });
      assert.deepEqual(await complete(inspectionId, 182_399), {
        error: "errors.odometerBelowDeparture",
      });
      assert.equal((await readInspection(inspectionId)).status, "draft");
    });

    for (const category of ["Anhänger 2700", "AutoTransport-Anhänger", "Transport", null]) {
      test(`Gutfall: ${category ?? "no category"} needs no reading`, async () => {
        const { inspectionId } = await seed({ category, type: "departure", status: "completed" });
        assert.deepEqual(await complete(inspectionId), {
          error: "errors.inspectionAlreadyCompleted",
        });
      });
    }

    // --- signInspection: a vehicle protocol completed without a reading (before
    // elvis.4) is not signed; one with a reading, or without a tacho, is.

    test("Schlechtfall: a bus protocol completed without a reading is not signed", async () => {
      const { reservationId, inspectionId } = await seed({
        category: "Bus 9 Sitzer",
        type: "return",
        status: "completed",
      });
      assert.deepEqual(
        await actions.signInspection(inspectionId, { customerSignature: SIGNATURE }),
        { error: "errors.odometerRequired" },
      );
      const row = await readInspection(inspectionId);
      assert.equal(row.status, "completed");
      assert.equal(row.signedAt, null);
      assert.deepEqual(await activities(reservationId), []);
    });

    test("Gutfall: a bus protocol with a reading is signed", async () => {
      const { inspectionId } = await seed({
        category: "Bus 9 Sitzer",
        type: "return",
        status: "completed",
        odometerKm: 182_500,
      });
      assert.deepEqual(
        await actions.signInspection(inspectionId, { customerSignature: SIGNATURE }),
        { success: true },
      );
      assert.equal((await readInspection(inspectionId)).status, "signed");
    });

    test("Gutfall: a trailer protocol without a reading is signed", async () => {
      const { inspectionId } = await seed({
        category: "Kipperanhänger",
        type: "return",
        status: "completed",
      });
      assert.deepEqual(
        await actions.signInspection(inspectionId, { customerSignature: SIGNATURE }),
        { success: true },
      );
      assert.equal((await readInspection(inspectionId)).status, "signed");
    });

    // --- elvis.19: die Nachbelastung der Rueckgabe steht seit dem Umbau in
    // lib/reservations/return-charges.ts (dieselbe Rechnung wie die Rueckgabe per Link).
    // Dieser Fall haelt fest, was completeInspection davor schrieb.

    test("Gutfall: eine Rueckgabe ueber den Freikilometern schreibt die Mehrkilometer wie bisher", async () => {
      const { reservationId, inspectionId } = await seed({
        category: "Kombi",
        type: "return",
        status: "draft",
        departureOdometerKm: 1_000,
      });
      const [line] = await louezDb.db
        .select({ id: louezDb.reservationItems.id })
        .from(louezDb.reservationItems)
        .where(eq(louezDb.reservationItems.reservationId, reservationId));
      const itemId = `okm_parity_item_${String(counter).padStart(5, "0")}`;
      await louezDb.db.insert(louezDb.inspectionItems).values({
        id: itemId,
        inspectionId,
        reservationItemId: line!.id,
        productSnapshot: { name: "Kombi" },
        overallCondition: "good",
      });
      await louezDb.db.insert(louezDb.inspectionPhotos).values(
        ["Fahrzeug von vorne", "Beifahrerseite", "Heck", "Fahrerseite", "Tachostand"].map((caption, index) => ({
          id: `okm_parity_photo_${index}${String(counter).padStart(3, "0")}`,
          inspectionItemId: itemId,
          photoKey: `${STORE}/inspections/view${index}.jpg`,
          photoUrl: `/files/${STORE}/inspections/view${index}.jpg`,
          caption,
          displayOrder: index,
        })),
      );
      // 2 Miettage à 100 km frei (Vorgabe der Buchung), Satz 0.30: 1000 km gefahren, 800 zu viel.
      assert.deepEqual(await complete(inspectionId, 2_000), { success: true, repairDowntimeSuggestion: undefined });
      const [row] = await louezDb.db
        .select({
          status: louezDb.inspections.status,
          excessKm: louezDb.inspections.excessKm,
          mileageChargeAmount: louezDb.inspections.mileageChargeAmount,
        })
        .from(louezDb.inspections)
        .where(eq(louezDb.inspections.id, inspectionId));
      assert.deepEqual(row, { status: "completed", excessKm: 800, mileageChargeAmount: "240.00" });
      const charges = await louezDb.db
        .select({
          id: louezDb.payments.id,
          amount: louezDb.payments.amount,
          type: louezDb.payments.type,
          status: louezDb.payments.status,
          notes: louezDb.payments.notes,
        })
        .from(louezDb.payments)
        .where(eq(louezDb.payments.reservationId, reservationId));
      assert.equal(charges.length, 1);
      assert.deepEqual(
        { amount: charges[0]!.amount, type: charges[0]!.type, status: charges[0]!.status, notes: charges[0]!.notes },
        { amount: "240.00", type: "adjustment", status: "pending", notes: "Mehrkilometer: 800 km" },
      );
      assert.deepEqual(shared.invoices.map((call) => call.paymentId), [charges[0]!.id]);
      const types = (await activities(reservationId)).map(({ type }) => type).sort();
      assert.deepEqual(types, ["inspection_return_completed", "payment_initiated"]);
    });
  },
);
