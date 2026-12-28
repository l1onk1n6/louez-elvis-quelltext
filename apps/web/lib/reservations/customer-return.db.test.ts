import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { crc32, deflateSync } from "node:zlib";

import { and, eq } from "drizzle-orm";

import { createTestDatabase, skipWithoutTestDatabase, type TestDatabase } from "@louez/db/testing";

// Elvis (elvis.19, Stefan 28.12.2026): «Der Kunde sollte seine Rueckgabe auch selber machen
// koennen … wie bei der Selbstmiete. Es kann vorkommen, dass er nicht da ist.»
// Geprueft gegen eine echte Datenbank: Link erstellen, wiederverwenden, erneuern,
// zurueckziehen, ablaufen; die Rueckgabe schreibt dasselbe Protokoll wie das Dashboard
// (inspections/items/photos, Mehrkilometer, Verspaetung) und schliesst die Miete ab;
// ein zu kleiner Kilometerstand, ein fremder Laden, ein benutzter Link und eine schon
// abgeschlossene Miete werden abgewiesen, ohne etwas zu schreiben.

const STORE = "rlk_store_a_00000001";
const OTHER_STORE = "rlk_store_b_00000001";
const USER = "rlk_user_a_000000001";
const CUSTOMER = "rlk_customer_a_00001";
const CATEGORY = "rlk_category_000001";

type Shared = {
  files: Map<string, Buffer>;
  mails: Array<{ to: string; subject: string; attachments?: unknown[] }>;
  dispatched: Array<{ eventType: string; ctx: { actor: string } }>;
  invoices: string[];
};
const shared: Shared = { files: new Map(), mails: [], dispatched: [], invoices: [] };
Reflect.set(globalThis, "__louezCustomerReturn", shared);

const directory = mkdtempSync(join(tmpdir(), "louez-customer-return-"));
after(() => rmSync(directory, { recursive: true }));
const stub = (name: string, source: string) => {
  const path = join(directory, name);
  writeFileSync(path, source);
  return pathToFileURL(path).href;
};
const S = "globalThis.__louezCustomerReturn";
const stubs: Record<string, string> = {
  "@/lib/storage/files": stub(
    "files.mjs",
    `export const getImageFiles = () => ({
  upload: async (key, body) => { ${S}.files.set(key, body); return { key }; },
  url: async (key) => "/files/" + key,
  delete: async (key) => { ${S}.files.delete(key); },
});`,
  ),
  "@/lib/evlog": stub("evlog.mjs", "export const log = { warn: () => {}, info: () => {}, error: () => {} };"),
  "@/lib/email/client": stub(
    "email-client.mjs",
    `export const sendEmail = async (options) => { ${S}.mails.push(options); return { messageId: "m-" + ${S}.mails.length }; };`,
  ),
  "@/lib/pdf/generate-inspection": stub(
    "generate-inspection.mjs",
    `export const getInspectionReportPdfBuffer = async () => ({ buffer: Buffer.from("%PDF-1.4"), fileName: "Rueckgabeprotokoll.pdf" });`,
  ),
  "@/lib/notifications/dispatcher": stub(
    "dispatcher.mjs",
    `export const dispatchNotification = async (eventType, ctx) => { ${S}.dispatched.push({ eventType, ctx }); return {}; };`,
  ),
  "@/lib/invoicing/service": stub(
    "invoicing.mjs",
    `export const generateInvoiceForPayment = async (paymentId) => { ${S}.invoices.push(paymentId); return { status: "skipped", reason: "test" }; };`,
  ),
  "@/lib/invoicing/mileage-invoice-email": stub(
    "mileage-mail.mjs",
    "export const sendMileageInvoiceEmail = async () => ({ sent: false });",
  ),
  "next/navigation": stub("next-navigation.mjs", "export const redirect = () => { throw new Error('redirect'); };"),
};
// Its real path, where pnpm puts its own dependencies beside it (as inspection-photo-files).
const FILES_SDK = pathToFileURL(
  `${realpathSync(fileURLToPath(new URL("../../node_modules/files-sdk", import.meta.url)))}/dist/`,
);
Reflect.get(
  nodeModule,
  "registerHooks",
)({
  resolve(specifier: string, context: unknown, next: (specifier: string, context: unknown) => unknown) {
    if (specifier === "server-only") return { url: "node:module", shortCircuit: true };
    if (specifier === "files-sdk" || specifier.startsWith("files-sdk/")) {
      const entry = specifier === "files-sdk" ? "index.js" : `${specifier.slice(10)}/index.js`;
      return { url: new URL(entry, FILES_SDK).href, shortCircuit: true };
    }
    // lib/email/return-link.ts holt sendEmail relativ (./client), wie die anderen Mails.
    const parent = (context as { parentURL?: string }).parentURL ?? "";
    if (specifier === "./client" && parent.includes("/lib/email/")) {
      return { url: stubs["@/lib/email/client"]!, shortCircuit: true };
    }
    const url = stubs[specifier];
    return url ? { url, shortCircuit: true } : next(specifier, context);
  },
});

/** Ein vollstaendiges PNG (die Unterschrift wird auf Aufbau und Pruefsummen geprueft). */
function signaturePng(): string {
  const width = 24;
  const height = 24;
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // Bittiefe
  header[9] = 2; // RGB
  const rows = Buffer.concat(
    Array.from({ length: height }, () => Buffer.concat([Buffer.from([0]), randomBytes(width * 3)])),
  );
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString("base64")}`;
}
const jpeg = () =>
  `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(400)]).toString("base64")}`;
const VIEWS = ["Fahrzeug von vorne", "Beifahrerseite", "Heck", "Fahrerseite", "Tachostand"];

describe(
  "Rueckgabe durch den Kunden per Link (database)",
  { skip: skipWithoutTestDatabase() },
  () => {
    let database: TestDatabase;
    let louezDb: typeof import("@louez/db");
    let links: typeof import("./return-link.server");
    let customerReturn: typeof import("./customer-return.server");
    let counter = 0;

    before(async () => {
      database = await createTestDatabase("customer_return_link");
      louezDb = await import("@louez/db");
      links = await import("./return-link.server");
      customerReturn = await import("./customer-return.server");
      await louezDb.db.insert(louezDb.users).values({ id: USER, email: "owner@rlk.test" });
      await louezDb.db.insert(louezDb.stores).values([
        { id: STORE, userId: USER, name: "Elvis", slug: "rlk-store", email: "laden@rlk.test" },
        { id: OTHER_STORE, userId: USER, name: "Andere", slug: "rlk-other" },
      ]);
      await louezDb.db.insert(louezDb.customers).values({
        id: CUSTOMER,
        storeId: STORE,
        email: "ada@rlk.test",
        firstName: "Ada",
        lastName: "Lovelace",
      });
      await louezDb.db.insert(louezDb.categories).values({ id: CATEGORY, storeId: STORE, name: "Limousine" });
    });

    after(async () => {
      await louezDb?.db.$client.end();
      await database?.drop();
    });

    beforeEach(() => {
      shared.files.clear();
      shared.mails.length = 0;
      shared.dispatched.length = 0;
      shared.invoices.length = 0;
    });

    /** Eine laufende Miete eines Personenwagens mit unterschriebenem Abholprotokoll. */
    async function seed(options: { endDate?: Date; status?: "ongoing" | "completed"; departureKm?: number } = {}) {
      counter += 1;
      const n = String(counter).padStart(4, "0");
      const reservationId = `rlk_reservation_${n}`;
      const productId = `rlk_product_00000${n}`;
      const itemId = `rlk_res_item_0000${n}`;
      const start = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
      await louezDb.db.insert(louezDb.products).values({
        id: productId,
        storeId: STORE,
        categoryId: CATEGORY,
        name: `Opel Astra ${n}`,
        price: "49.00",
        pricingMode: "day",
      });
      await louezDb.db.insert(louezDb.reservations).values({
        id: reservationId,
        storeId: STORE,
        customerId: CUSTOMER,
        number: `rlk-${counter}`,
        status: options.status ?? "ongoing",
        startDate: start,
        endDate: options.endDate ?? new Date(start.getTime() + 4 * 24 * 60 * 60 * 1000),
        pickedUpAt: start,
        subtotalAmount: "196.00",
        depositAmount: "500.00",
        totalAmount: "196.00",
        dailyMileageAllowanceKm: 100,
        mileageRatePerKm: "0.50",
      });
      await louezDb.db.insert(louezDb.reservationItems).values({
        id: itemId,
        reservationId,
        productId,
        quantity: 1,
        unitPrice: "49.00",
        depositPerUnit: "500.00",
        totalPrice: "196.00",
        productSnapshot: { name: `Opel Astra ${n}`, description: null, images: [] },
      });
      await louezDb.db.insert(louezDb.inspections).values({
        id: `rlk_departure_00${n}`,
        storeId: STORE,
        reservationId,
        type: "departure",
        status: "signed",
        odometerKm: options.departureKm ?? 1000,
      });
      return { reservationId, itemId };
    }

    const input = (itemId: string, odometerKm: number) => ({
      odometerKm,
      returnAddress: "Bahnhofstrasse 1, 8001 Zürich",
      returnLatitude: 47.37,
      returnLongitude: 8.54,
      signature: signaturePng(),
      damage: "none" as const,
      damageDescription: "",
      sections: [{ key: itemId, photos: VIEWS.map((caption) => ({ caption, dataUrl: jpeg() })) }],
    });
    const tokenOf = (url: string) => decodeURIComponent(url.split("/rueckgabe/")[1]!);
    const issue = (reservationId: string, reuse = true) =>
      links.issueReturnLink({ storeId: STORE, reservationId, userId: USER, reuse });
    async function readReservation(reservationId: string) {
      const [row] = await louezDb.db
        .select({ status: louezDb.reservations.status, returnedAt: louezDb.reservations.returnedAt })
        .from(louezDb.reservations)
        .where(eq(louezDb.reservations.id, reservationId));
      return row!;
    }
    async function returnInspections(reservationId: string) {
      return louezDb.db
        .select()
        .from(louezDb.inspections)
        .where(and(eq(louezDb.inspections.reservationId, reservationId), eq(louezDb.inspections.type, "return")));
    }

    test("Link: wiederverwendet, erneuert (alter ungueltig), zurueckgezogen", async () => {
      const { reservationId } = await seed();
      const first = await issue(reservationId);
      assert.ok(first.ok && first.created);
      assert.match(first.url, /\/rueckgabe\/[A-Za-z0-9_-]{43}$/);
      const [stored] = await louezDb.db
        .select()
        .from(louezDb.reservationReturnLinks)
        .where(eq(louezDb.reservationReturnLinks.id, first.linkId));
      assert.ok(stored && stored.tokenHash.length === 64 && !stored.tokenHash.includes(first.token), "nur der Hash");

      const again = await issue(reservationId);
      assert.ok(again.ok && !again.created && again.token === first.token, "derselbe Link fuer «kopieren»");

      const renewed = await issue(reservationId, false);
      assert.ok(renewed.ok && renewed.created && renewed.token !== first.token);
      assert.deepEqual(await links.resolveReturnLink("rlk-store", first.token), { invalid: "revoked" });
      const resolved = await links.resolveReturnLink("rlk-store", renewed.token);
      assert.ok(!("invalid" in resolved) && resolved.link.reservationId === reservationId);

      assert.equal(await links.revokeReturnLinks({ storeId: STORE, reservationId, userId: USER }), 1);
      assert.deepEqual(await links.resolveReturnLink("rlk-store", renewed.token), { invalid: "revoked" });
      const status = await links.getReturnLinkStatus(louezDb.db, STORE, reservationId);
      assert.equal(status.active, null);
    });

    test("Link: abgelaufen gilt nicht", async () => {
      const { reservationId, itemId } = await seed();
      const issued = await issue(reservationId);
      assert.ok(issued.ok);
      await louezDb.db
        .update(louezDb.reservationReturnLinks)
        .set({ expiresAt: new Date(Date.now() - 60_000) })
        .where(eq(louezDb.reservationReturnLinks.id, issued.linkId));
      assert.deepEqual(await links.resolveReturnLink("rlk-store", issued.token), { invalid: "expired" });
      const result = await customerReturn.submitCustomerReturn("rlk-store", issued.token, input(itemId, 1200));
      assert.ok("error" in result);
      assert.equal((await readReservation(reservationId)).status, "ongoing");
    });

    test("fremder Laden im Pfad: nichts gefunden, nichts geschrieben", async () => {
      const { reservationId, itemId } = await seed();
      const issued = await issue(reservationId);
      assert.ok(issued.ok);
      assert.deepEqual(await links.resolveReturnLink("rlk-other", issued.token), { invalid: "unknown" });
      assert.deepEqual(await links.resolveReturnLink("gibt-es-nicht", issued.token), { invalid: "store" });
      const result = await customerReturn.submitCustomerReturn("rlk-other", issued.token, input(itemId, 1200));
      assert.ok("error" in result);
      assert.equal((await returnInspections(reservationId)).length, 0);
      assert.equal((await readReservation(reservationId)).status, "ongoing");
      assert.equal(shared.files.size, 0);
    });

    test("Kilometerstand unter der Abholung: abgewiesen, nichts geschrieben", async () => {
      const { reservationId, itemId } = await seed({ departureKm: 1000 });
      const issued = await issue(reservationId);
      assert.ok(issued.ok);
      const result = await customerReturn.submitCustomerReturn("rlk-store", issued.token, input(itemId, 900));
      assert.ok("error" in result && /Abholung/.test(result.error), JSON.stringify(result));
      assert.equal((await returnInspections(reservationId)).length, 0);
      assert.equal((await readReservation(reservationId)).status, "ongoing");
      assert.equal(shared.files.size, 0, "keine Fotos hochgeladen");
      const again = await links.resolveReturnLink("rlk-store", issued.token);
      assert.ok(!("invalid" in again), "der Link gilt weiter");
    });

    test("fehlende Pflichtfotos: abgewiesen", async () => {
      const { reservationId, itemId } = await seed();
      const issued = await issue(reservationId);
      assert.ok(issued.ok);
      const partial = input(itemId, 1200);
      partial.sections[0]!.photos.pop();
      const result = await customerReturn.submitCustomerReturn("rlk-store", issued.token, partial);
      assert.ok("error" in result && /fünf/.test(result.error));
    });

    test("Rueckgabe: Protokoll wie im Dashboard, Mehrkilometer, Miete abgeschlossen, Link verbraucht", async () => {
      const { reservationId, itemId } = await seed({ departureKm: 1000 });
      const issued = await issue(reservationId);
      assert.ok(issued.ok);
      // 2 Tage gefahren bis jetzt, gebucht 4 Tage à 100 km = 400 km frei; 1500 km gefahren.
      const result = await customerReturn.submitCustomerReturn("rlk-store", issued.token, input(itemId, 2500));
      assert.ok("success" in result, JSON.stringify(result));
      assert.equal(result.excessKm, 1100);
      assert.equal(result.mileageAmount, 550);
      assert.equal(result.lateDays, 0);

      const [inspection] = await returnInspections(reservationId);
      assert.ok(inspection);
      assert.equal(inspection.status, "signed");
      assert.equal(inspection.odometerKm, 2500);
      assert.equal(inspection.excessKm, 1100);
      assert.equal(inspection.mileageChargeAmount, "550.00");
      assert.equal(inspection.performedById, null);
      assert.ok(inspection.notes?.startsWith("Rückgabe durch Kunde per Link"));
      assert.ok(inspection.customerSignature?.startsWith("data:image/png;base64,"));
      const items = await louezDb.db
        .select()
        .from(louezDb.inspectionItems)
        .where(eq(louezDb.inspectionItems.inspectionId, inspection.id));
      assert.equal(items.length, 1);
      assert.equal(items[0]!.reservationItemId, itemId);
      const photos = await louezDb.db
        .select()
        .from(louezDb.inspectionPhotos)
        .where(eq(louezDb.inspectionPhotos.inspectionItemId, items[0]!.id));
      assert.deepEqual(photos.map((p) => p.caption).sort(), [...VIEWS].sort());
      assert.ok(photos.every((p) => p.photoKey.startsWith(`${STORE}/inspections/`) && shared.files.has(p.photoKey)));

      const reservation = await readReservation(reservationId);
      assert.equal(reservation.status, "completed");
      assert.ok(reservation.returnedAt);

      const charges = await louezDb.db
        .select()
        .from(louezDb.payments)
        .where(eq(louezDb.payments.reservationId, reservationId));
      assert.equal(charges.length, 1);
      assert.equal(charges[0]!.amount, "550.00");
      assert.equal(charges[0]!.status, "pending");
      assert.deepEqual(shared.invoices, [charges[0]!.id]);

      const activity = await louezDb.db
        .select()
        .from(louezDb.reservationActivity)
        .where(eq(louezDb.reservationActivity.reservationId, reservationId));
      const byType = (type: string) => activity.filter((row) => row.activityType === type);
      assert.equal(byType("inspection_return_completed")[0]?.description, "Rückgabe durch Kunde per Link");
      assert.equal(byType("inspection_return_completed")[0]?.metadata?.source, "customer_return_link");
      assert.equal(byType("returned").length, 1);
      assert.equal(byType("returned")[0]?.metadata?.actor, "customer");
      assert.equal(byType("inspection_signed").length, 1);

      const [link] = await louezDb.db
        .select()
        .from(louezDb.reservationReturnLinks)
        .where(eq(louezDb.reservationReturnLinks.id, issued.linkId));
      assert.ok(link?.usedAt);
      assert.equal(link?.inspectionId, inspection.id);

      assert.deepEqual(
        shared.mails.map((mail) => mail.to).sort(),
        ["ada@rlk.test", "laden@rlk.test"],
      );
      const logs = await louezDb.db
        .select({ templateType: louezDb.emailLogs.templateType, status: louezDb.emailLogs.status })
        .from(louezDb.emailLogs)
        .where(eq(louezDb.emailLogs.reservationId, reservationId));
      assert.deepEqual(logs.map((row) => row.templateType).sort(), [
        "reservation_return_link_confirmation",
        "reservation_return_link_owner",
      ]);
      assert.deepEqual(shared.dispatched.map((d) => [d.eventType, d.ctx.actor]), [["reservation_completed", "customer"]]);

      // Derselbe Link ein zweites Mal: verbraucht.
      const twice = await customerReturn.submitCustomerReturn("rlk-store", issued.token, input(itemId, 2600));
      assert.ok("error" in twice);
      assert.equal((await returnInspections(reservationId)).length, 1);
      // Nach dem Abschluss gibt es keinen neuen Link.
      assert.deepEqual(await issue(reservationId), { ok: false, error: "notOngoing" });
    });

    test("Verspaetung nach dem Abschicken gerechnet (elvis.17), Freikilometer wachsen mit", async () => {
      const endDate = new Date(Date.now() - 30 * 60 * 60 * 1000); // 30 h zu spaet -> 2 Tage
      const { reservationId, itemId } = await seed({ endDate, departureKm: 1000 });
      const issued = await issue(reservationId);
      assert.ok(issued.ok);
      assert.ok(issued.expiresAt.getTime() > Date.now(), "auch nach dem Mietende 7 Tage gueltig");
      const result = await customerReturn.submitCustomerReturn("rlk-store", issued.token, input(itemId, 1100));
      assert.ok("success" in result, JSON.stringify(result));
      assert.equal(result.lateDays, 2);
      assert.equal(result.lateAmount, 98);
      assert.equal(result.excessKm, 0);
      const late = await louezDb.db
        .select()
        .from(louezDb.payments)
        .where(eq(louezDb.payments.reservationId, reservationId));
      assert.equal(late.length, 1);
      assert.ok(late[0]!.notes?.startsWith("Verspätung:"));
    });

    test("schon abgeschlossen: kein Link; abgeschlossen nach dem Senden: abgewiesen", async () => {
      const done = await seed({ status: "completed" });
      assert.deepEqual(await issue(done.reservationId), { ok: false, error: "notOngoing" });

      const { reservationId, itemId } = await seed();
      const issued = await issue(reservationId);
      assert.ok(issued.ok);
      await louezDb.db
        .update(louezDb.reservations)
        .set({ status: "completed", returnedAt: new Date() })
        .where(eq(louezDb.reservations.id, reservationId));
      const result = await customerReturn.submitCustomerReturn("rlk-store", issued.token, input(itemId, 1200));
      assert.ok("error" in result && /abgeschlossen/.test(result.error), JSON.stringify(result));
      assert.equal((await returnInspections(reservationId)).length, 0);
    });

    test("Selbstmiete: kein Rueckgabe-Link", async () => {
      const { reservationId } = await seed();
      await louezDb.db.insert(louezDb.customerRentalSelfService).values({
        id: `rlk_selfservice_${counter}`.padEnd(21, "0").slice(0, 21),
        storeId: STORE,
        customerId: CUSTOMER,
        productId: `rlk_product_00000${String(counter).padStart(4, "0")}`,
        reservationId,
        createdByUserId: USER,
        tokenHash: "f".repeat(64),
        tokenExpiresAt: new Date(Date.now() + 86_400_000),
        status: "active",
      });
      assert.deepEqual(await issue(reservationId), { ok: false, error: "selfService" });
    });

    test("tokenOf liest den Pfad", () => assert.equal(tokenOf("https://x/rueckgabe/abc"), "abc"));
  },
);
