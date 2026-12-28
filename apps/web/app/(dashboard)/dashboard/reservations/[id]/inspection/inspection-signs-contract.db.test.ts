import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { and, eq } from "drizzle-orm";

import { createTestDatabase, skipWithoutTestDatabase, type TestDatabase } from "@louez/db/testing";

// Elvis (elvis.3, wie v2 / Stefan 23.12.2026): die Unterschrift des Kunden im
// Abholprotokoll unterschreibt zugleich den Mietvertrag -- im Laden (`in_store`),
// mit derselben Unterschrift und dem Namen des Kunden, und der Vertrag wird neu
// erzeugt. Ein schon unterschriebener Vertrag bleibt unveraendert, das
// Rueckgabeprotokoll unterschreibt nichts, eine stornierte Buchung auch nicht.

const STORE = "isc_store_a_00000001";
const USER = "isc_user_a_000000001";
const CUSTOMER = "isc_customer_a_00001";
const SIGNATURE = `data:image/png;base64,${"iVBORw0KGgo".padEnd(400, "A")}`;

const shared: { contracts: { reservationId: string; regenerate?: boolean }[]; errors: unknown[] } =
  { contracts: [], errors: [] };
Reflect.set(globalThis, "__louezInspectionSignsContract", shared);

const directory = mkdtempSync(join(tmpdir(), "louez-inspection-signs-contract-"));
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
    `const shared = globalThis.__louezInspectionSignsContract;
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
    `const shared = globalThis.__louezInspectionSignsContract;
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
  "the pickup protocol's signature signs the contract (database)",
  {
    skip: skipWithoutTestDatabase(),
  },
  () => {
    let database: TestDatabase;
    let louezDb: typeof import("@louez/db");
    let actions: typeof import("./actions");
    let counter = 0;

    before(async () => {
      database = await createTestDatabase("inspection_signs_contract");
      louezDb = await import("@louez/db");
      actions = await import("./actions");
      await louezDb.db.insert(louezDb.users).values({ id: USER, email: "owner@isc.test" });
      await louezDb.db
        .insert(louezDb.stores)
        .values({ id: STORE, userId: USER, name: "Elvis", slug: "isc-store" });
      await louezDb.db.insert(louezDb.customers).values({
        id: CUSTOMER,
        storeId: STORE,
        email: "ada@isc.test",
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
    });

    /** A reservation and one inspection of it, not signed yet. */
    async function seed(options: {
      type: "departure" | "return";
      status?: "confirmed" | "ongoing" | "cancelled";
      signed?: { at: Date; method: "account" | "in_store" };
    }) {
      counter += 1;
      const reservationId = `isc_reservation_${String(counter).padStart(4, "0")}`;
      const inspectionId = `isc_inspection_${String(counter).padStart(5, "0")}`;
      await louezDb.db.insert(louezDb.reservations).values({
        id: reservationId,
        storeId: STORE,
        customerId: CUSTOMER,
        number: `isc-${counter}`,
        status: options.status ?? "confirmed",
        startDate: new Date("2031-05-10T09:00:00.000Z"),
        endDate: new Date("2031-05-12T09:00:00.000Z"),
        subtotalAmount: "10.00",
        depositAmount: "0.00",
        totalAmount: "10.00",
        ...(options.signed
          ? {
              signedAt: options.signed.at,
              signatureMethod: options.signed.method,
              signatureIp: "203.0.113.1",
            }
          : {}),
      });
      await louezDb.db.insert(louezDb.inspections).values({
        id: inspectionId,
        storeId: STORE,
        reservationId,
        type: options.type,
        status: "completed",
      });
      return { reservationId, inspectionId };
    }

    async function read(reservationId: string) {
      const [reservation] = await louezDb.db
        .select({
          signedAt: louezDb.reservations.signedAt,
          signatureMethod: louezDb.reservations.signatureMethod,
          signatureIp: louezDb.reservations.signatureIp,
        })
        .from(louezDb.reservations)
        .where(eq(louezDb.reservations.id, reservationId));
      const drawn = await louezDb.db
        .select()
        .from(louezDb.reservationContractSignatures)
        .where(eq(louezDb.reservationContractSignatures.reservationId, reservationId));
      const contractSigned = await louezDb.db
        .select({
          metadata: louezDb.reservationActivity.metadata,
          userId: louezDb.reservationActivity.userId,
        })
        .from(louezDb.reservationActivity)
        .where(
          and(
            eq(louezDb.reservationActivity.reservationId, reservationId),
            eq(louezDb.reservationActivity.activityType, "contract_signed"),
          ),
        );
      return { reservation: reservation!, drawn, contractSigned };
    }

    async function inspectionStatus(inspectionId: string) {
      const [row] = await louezDb.db
        .select({ status: louezDb.inspections.status })
        .from(louezDb.inspections)
        .where(eq(louezDb.inspections.id, inspectionId));
      return row?.status;
    }

    test("Gutfall: the departure signature signs the unsigned contract in store", async () => {
      const { reservationId, inspectionId } = await seed({ type: "departure" });
      const result = await actions.signInspection(inspectionId, { customerSignature: SIGNATURE });
      assert.deepEqual(result, { success: true });
      assert.equal(await inspectionStatus(inspectionId), "signed");

      const { reservation, drawn, contractSigned } = await read(reservationId);
      assert.ok(reservation.signedAt instanceof Date, "signedAt set");
      assert.equal(reservation.signatureMethod, "in_store");
      assert.equal(reservation.signatureIp, "198.51.100.7");
      assert.equal(drawn.length, 1);
      assert.equal(drawn[0]!.signerName, "Ada Lovelace");
      assert.equal(drawn[0]!.image, SIGNATURE);
      assert.equal(contractSigned.length, 1);
      assert.deepEqual(contractSigned[0]!.metadata, {
        method: "in_store",
        signerName: "Ada Lovelace",
        source: "inspection",
      });
      assert.equal(contractSigned[0]!.userId, USER);
      assert.deepEqual(shared.contracts, [{ reservationId, regenerate: true }]);
      assert.deepEqual(shared.errors, []);
    });

    test("Gutfall: an ongoing reservation's departure signature signs it too", async () => {
      const { reservationId, inspectionId } = await seed({ type: "departure", status: "ongoing" });
      assert.deepEqual(
        await actions.signInspection(inspectionId, { customerSignature: SIGNATURE }),
        {
          success: true,
        },
      );
      assert.equal((await read(reservationId)).reservation.signatureMethod, "in_store");
    });

    test("Schlechtfall: a contract already signed stays as it was", async () => {
      const signedAt = new Date("2031-05-01T08:00:00.000Z");
      const { reservationId, inspectionId } = await seed({
        type: "departure",
        signed: { at: signedAt, method: "account" },
      });
      assert.deepEqual(
        await actions.signInspection(inspectionId, { customerSignature: SIGNATURE }),
        {
          success: true,
        },
      );
      assert.equal(await inspectionStatus(inspectionId), "signed");
      const { reservation, drawn, contractSigned } = await read(reservationId);
      assert.equal(reservation.signedAt?.toISOString(), signedAt.toISOString());
      assert.equal(reservation.signatureMethod, "account");
      assert.equal(reservation.signatureIp, "203.0.113.1");
      assert.equal(drawn.length, 0);
      assert.equal(contractSigned.length, 0);
      assert.deepEqual(shared.contracts, []);
    });

    test("Schlechtfall: the return protocol's signature signs no contract", async () => {
      const { reservationId, inspectionId } = await seed({ type: "return", status: "ongoing" });
      assert.deepEqual(
        await actions.signInspection(inspectionId, { customerSignature: SIGNATURE }),
        {
          success: true,
        },
      );
      const { reservation, drawn, contractSigned } = await read(reservationId);
      assert.equal(reservation.signedAt, null);
      assert.equal(reservation.signatureMethod, null);
      assert.equal(drawn.length, 0);
      assert.equal(contractSigned.length, 0);
      assert.deepEqual(shared.contracts, []);
    });

    test("Schlechtfall: a cancelled reservation's contract is not signed", async () => {
      const { reservationId, inspectionId } = await seed({
        type: "departure",
        status: "cancelled",
      });
      assert.deepEqual(
        await actions.signInspection(inspectionId, { customerSignature: SIGNATURE }),
        {
          success: true,
        },
      );
      const { reservation, contractSigned } = await read(reservationId);
      assert.equal(reservation.signedAt, null);
      assert.equal(contractSigned.length, 0);
      assert.deepEqual(shared.contracts, []);
    });

    test("a second signature of the same protocol is refused and changes nothing", async () => {
      const { reservationId, inspectionId } = await seed({ type: "departure" });
      await actions.signInspection(inspectionId, { customerSignature: SIGNATURE });
      const first = await read(reservationId);
      shared.contracts.length = 0;
      assert.deepEqual(
        await actions.signInspection(inspectionId, { customerSignature: SIGNATURE }),
        {
          error: "errors.inspectionAlreadySigned",
        },
      );
      const second = await read(reservationId);
      assert.equal(
        second.reservation.signedAt?.toISOString(),
        first.reservation.signedAt?.toISOString(),
      );
      assert.equal(second.contractSigned.length, 1);
      assert.deepEqual(shared.contracts, []);
    });
  },
);
