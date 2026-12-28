import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { createTestDatabase, skipWithoutTestDatabase, type TestDatabase } from "@louez/db/testing";

// Elvis (elvis.7, Stefan 23.12.2026): die Mehrkilometer-Rechnung geht von selbst an den Kunden,
// sobald sie entsteht -- nur wenn dieser Aufruf sie erzeugt hat, nur fuer eine offene
// Nachbelastung, Text «zahlbar per Ueberweisung mit QR-Zahlteil», nie mit einem Fehler nach aussen.

const STORE = "mie_store_a_00000001";
const USER = "mie_user_a_000000001";
const CUSTOMER = "mie_customer_a_00001";

type Sent = { invoiceId: string; storeId: string; texts: Record<string, string> };
const shared: { sent: Sent[]; fail: boolean; logs: unknown[] } = {
  sent: [],
  fail: false,
  logs: [],
};
Reflect.set(globalThis, "__louezMileageInvoiceEmail", shared);

const MESSAGES = fileURLToPath(new URL("../../messages/", import.meta.url));
Reflect.set(globalThis, "__louezMileageMessages", (locale: string) =>
  JSON.parse(readFileSync(join(MESSAGES, `${locale}.json`), "utf8")),
);

const directory = mkdtempSync(join(tmpdir(), "louez-mileage-invoice-email-"));
after(() => rmSync(directory, { recursive: true }));
const stub = (name: string, source: string) => {
  const path = join(directory, name);
  writeFileSync(path, source);
  return pathToFileURL(path).href;
};
const stubs: Record<string, string> = {
  "@/lib/email/send-invoice-email": stub(
    "send-invoice-email.mjs",
    `const shared = globalThis.__louezMileageInvoiceEmail;
export const sendInvoiceEmail = async (params) => {
  if (shared.fail) throw new Error("smtp down");
  shared.sent.push(params);
  return { status: "sent" };
};`,
  ),
  "@/lib/evlog": stub(
    "evlog.mjs",
    `const shared = globalThis.__louezMileageInvoiceEmail;
export const log = { warn: (...a) => shared.logs.push(a), info: () => {}, error: (...a) => shared.logs.push(a) };`,
  ),
  // The catalogue itself, as next-intl reads it: the test reads the real wording.
  "next-intl/server": stub(
    "next-intl-server.mjs",
    `export const getTranslations = async ({ locale, namespace }) => {
  let node = globalThis.__louezMileageMessages(locale);
  for (const part of namespace.split(".")) node = node[part];
  return (key, values = {}) => String(node[key]).replace(/\\{(\\w+)\\}/g, (_, name) => String(values[name]));
};`,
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

describe(
  "the extra-mileage invoice goes to the customer (database)",
  { skip: skipWithoutTestDatabase() },
  () => {
    let database: TestDatabase;
    let louezDb: typeof import("@louez/db");
    let mod: typeof import("./mileage-invoice-email");
    let counter = 0;

    before(async () => {
      database = await createTestDatabase("mileage_invoice_email");
      louezDb = await import("@louez/db");
      mod = await import("./mileage-invoice-email");
      await louezDb.db.insert(louezDb.users).values({ id: USER, email: "owner@mie.test" });
      await louezDb.db.insert(louezDb.stores).values({
        id: STORE,
        userId: USER,
        name: "Elvis",
        slug: "mie-store",
        settings: { bankDetails: "IBAN CH00 0000 0000 0000 0000 0" } as never,
      });
      await louezDb.db.insert(louezDb.customers).values({
        id: CUSTOMER,
        storeId: STORE,
        email: "ada@mie.test",
        firstName: "Ada",
        lastName: "Lovelace",
      });
    });

    after(async () => {
      await louezDb?.db.$client.end();
      await database?.drop();
    });

    beforeEach(() => {
      shared.sent.length = 0;
      shared.logs.length = 0;
      shared.fail = false;
    });

    async function seed(payment: {
      amount: string;
      status?: "pending" | "completed";
      type?: "adjustment" | "rental";
      notes?: string | null;
      locale?: string | null;
    }) {
      counter += 1;
      const n = String(counter).padStart(4, "0");
      const reservationId = `mie_reservation_${n}`;
      const paymentId = `mie_payment_00000${n}`;
      await louezDb.db.insert(louezDb.reservations).values({
        id: reservationId,
        storeId: STORE,
        customerId: CUSTOMER,
        number: `2026-${n}`,
        status: "completed",
        locale: payment.locale ?? null,
        startDate: new Date("2031-05-10T09:00:00.000Z"),
        endDate: new Date("2031-05-12T09:00:00.000Z"),
        subtotalAmount: "200.00",
        depositAmount: "0.00",
        totalAmount: "200.00",
      });
      await louezDb.db.insert(louezDb.payments).values({
        id: paymentId,
        reservationId,
        amount: payment.amount,
        type: payment.type ?? "adjustment",
        method: "other",
        status: payment.status ?? "pending",
        currency: "CHF",
        notes: payment.notes === undefined ? "Mehrkilometer: 175 km" : payment.notes,
      });
      const generated = {
        status: "generated" as const,
        invoiceId: `mie_invoice_000000${n}`,
        documentId: `mie_document_00000${n}`,
        number: `F-2031-${n}`,
        reservationId,
        kind: "complementary" as const,
        isFirstInvoice: false,
      };
      return { reservationId, paymentId, generated };
    }

    test("Gutfall: a freshly generated invoice for an open charge is mailed, with the QR payment note", async () => {
      const { paymentId, generated } = await seed({ amount: "87.50" });
      assert.equal(
        await mod.sendMileageInvoiceEmail({ generation: generated as never, paymentId }),
        "sent",
      );
      assert.equal(shared.sent.length, 1);
      const [mail] = shared.sent;
      assert.equal(mail!.invoiceId, generated.invoiceId);
      assert.equal(mail!.storeId, STORE);
      assert.equal(mail!.texts.subject, `Rechnung ${generated.number} – Mehrkilometer`);
      assert.match(
        mail!.texts.intro,
        /Nr\. 2026-\d{4}.*175 Mehrkilometer.*Rechnung F-2031-\d{4} über CHF 87\.50/,
      );
      assert.match(mail!.texts.paymentNote, /Zahlbar per Überweisung mit dem QR-Zahlteil/);
      assert.match(mail!.texts.paymentNote, /IBAN CH00/);
    });

    test("Gutfall: the customer's language (French) is used", async () => {
      const { paymentId, generated } = await seed({ amount: "10.00", locale: "fr" });
      assert.equal(
        await mod.sendMileageInvoiceEmail({ generation: generated as never, paymentId }),
        "sent",
      );
      assert.match(shared.sent[0]!.texts.subject, /kilomètres supplémentaires/);
      assert.match(shared.sent[0]!.texts.paymentNote, /QR/);
    });

    test("Schlechtfall: an invoice that already existed (already_invoiced) is never mailed again", async () => {
      const { paymentId } = await seed({ amount: "87.50" });
      const result = await mod.sendMileageInvoiceEmail({
        generation: { status: "skipped", reason: "already_invoiced" } as never,
        paymentId,
      });
      assert.equal(result, "skipped");
      assert.equal(shared.sent.length, 0);
    });

    test("Schlechtfall: a charge already paid, a zero charge, a rental row: no mail", async () => {
      for (const payment of [
        { amount: "87.50", status: "completed" as const },
        { amount: "0.00" },
        { amount: "300.00", type: "rental" as const },
      ]) {
        const { paymentId, generated } = await seed(payment);
        assert.equal(
          await mod.sendMileageInvoiceEmail({ generation: generated as never, paymentId }),
          "skipped",
        );
      }
      assert.equal(shared.sent.length, 0);
    });

    test("Schlechtfall: a failing mail server never throws out of it", async () => {
      const { paymentId, generated } = await seed({ amount: "87.50" });
      shared.fail = true;
      assert.equal(
        await mod.sendMileageInvoiceEmail({ generation: generated as never, paymentId }),
        "failed",
      );
      assert.equal(shared.logs.length, 1);
    });

    test("without a km figure in the note, the plain invoice wording is used", async () => {
      const { paymentId, generated } = await seed({ amount: "12.00", notes: null });
      assert.equal(
        await mod.sendMileageInvoiceEmail({ generation: generated as never, paymentId }),
        "sent",
      );
      assert.match(
        shared.sent[0]!.texts.intro,
        /anbei erhalten Sie die Rechnung F-2031-\d{4} über CHF 12\.00/,
      );
    });
  },
);
