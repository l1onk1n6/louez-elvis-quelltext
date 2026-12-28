import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { and, eq } from "drizzle-orm";

import { createTestDatabase, skipWithoutTestDatabase, type TestDatabase } from "@louez/db/testing";

// Elvis (elvis.8, Stefan 23.12.2026): «Rechnung senden» -- eine bestehende Rechnung der Buchung
// mit PDF an den Kunden, bei offener Zahlung mit dem Hinweis auf den QR-Zahlteil; email_logs
// (sendInvoiceEmail) und ein Verlaufseintrag. Ohne zustellbare Adresse: klare Meldung, kein Versand.

const STORE = "sia_store_a_00000001";
const OTHER_STORE = "sia_store_b_00000001";
const USER = "sia_user_a_000000001";

type Sent = { invoiceId: string; storeId: string; texts: Record<string, string | undefined> };
const shared: { sent: Sent[]; role: string; mail: "sent" | "failed"; configured: boolean } = {
  sent: [],
  role: "owner",
  mail: "sent",
  configured: true,
};
Reflect.set(globalThis, "__louezSendInvoice", shared);
const MESSAGES = fileURLToPath(new URL("../../../../../messages/", import.meta.url));
Reflect.set(globalThis, "__louezSendInvoiceMessages", (locale: string) =>
  JSON.parse(readFileSync(join(MESSAGES, `${locale}.json`), "utf8")),
);

const directory = mkdtempSync(join(tmpdir(), "louez-send-invoice-"));
after(() => rmSync(directory, { recursive: true }));
const stub = (name: string, source: string) => {
  const path = join(directory, name);
  writeFileSync(path, source);
  return pathToFileURL(path).href;
};
const stubs: Record<string, string> = {
  "@/lib/email/send-invoice-email": stub(
    "send-invoice-email.mjs",
    `const shared = globalThis.__louezSendInvoice;
export const sendInvoiceEmail = async (params) => {
  shared.sent.push(params);
  return shared.mail === "sent" ? { status: "sent" } : { status: "failed", reason: "smtp down" };
};`,
  ),
  "@/lib/store-context": stub(
    "store-context.mjs",
    `const shared = globalThis.__louezSendInvoice;
export const getCurrentStore = async () => ({ id: ${JSON.stringify(STORE)}, userId: ${JSON.stringify(USER)}, role: shared.role,
  settings: { bankDetails: "IBAN CH00 1111 2222 3333 4444 5" } });
export const hasPermission = (role, permission) => role !== "nowrite" || permission === "read";`,
  ),
  "@/lib/auth": stub(
    "auth.mjs",
    `export const auth = async () => ({ user: { id: ${JSON.stringify(USER)} } });`,
  ),
  "@louez/email": stub(
    "email.mjs",
    `export const isEmailConfigured = () => globalThis.__louezSendInvoice.configured;`,
  ),
  "next/cache": stub("next-cache.mjs", "export const revalidatePath = () => undefined;"),
  "next-intl/server": stub(
    "next-intl-server.mjs",
    `export const getTranslations = async ({ locale, namespace }) => {
  let node = globalThis.__louezSendInvoiceMessages(locale);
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

describe("«Rechnung senden» (database)", { skip: skipWithoutTestDatabase() }, () => {
  let database: TestDatabase;
  let louezDb: typeof import("@louez/db");
  let actions: typeof import("./send-invoice-actions");
  let counter = 0;

  before(async () => {
    database = await createTestDatabase("send_invoice_action");
    louezDb = await import("@louez/db");
    actions = await import("./send-invoice-actions");
    await louezDb.db.insert(louezDb.users).values({ id: USER, email: "owner@sia.test" });
    await louezDb.db.insert(louezDb.stores).values([
      { id: STORE, userId: USER, name: "Elvis", slug: "sia-store" },
      { id: OTHER_STORE, userId: USER, name: "Other", slug: "sia-other" },
    ]);
  });

  after(async () => {
    await louezDb?.db.$client.end();
    await database?.drop();
  });

  beforeEach(() => {
    shared.sent.length = 0;
    shared.role = "owner";
    shared.mail = "sent";
    shared.configured = true;
  });

  /** A reservation with invoices: each with its payment's status. */
  async function seed(options: {
    email?: string;
    status?: "completed" | "confirmed";
    invoices: Array<{
      kind?: "initial" | "complementary" | "credit_note";
      paymentStatus: "pending" | "completed";
      total: string;
    }>;
    store?: string;
  }) {
    counter += 1;
    const n = String(counter).padStart(4, "0");
    const store = options.store ?? STORE;
    const customerId = `sia_customer_000${n}`;
    const reservationId = `sia_reservation_${n}`;
    await louezDb.db.insert(louezDb.customers).values({
      id: customerId,
      storeId: store,
      email: options.email ?? `kunde${n}@sia.test`,
      firstName: "Giulio",
      lastName: "Test",
    });
    await louezDb.db.insert(louezDb.reservations).values({
      id: reservationId,
      storeId: store,
      customerId,
      number: `2026-${n}`,
      status: options.status ?? "completed",
      startDate: new Date("2031-05-10T09:00:00.000Z"),
      endDate: new Date("2031-05-12T09:00:00.000Z"),
      subtotalAmount: "100.00",
      depositAmount: "0.00",
      totalAmount: "100.00",
    });
    const ids: string[] = [];
    for (const [i, inv] of options.invoices.entries()) {
      const id = `sia_invoice_${n}_000${i}`;
      const paymentId = `sia_payment_${n}_000${i}`;
      ids.push(id);
      await louezDb.db.insert(louezDb.payments).values({
        id: paymentId,
        reservationId,
        amount: inv.total,
        type: inv.kind === "complementary" ? "adjustment" : "rental",
        method: "other",
        status: inv.paymentStatus,
        currency: "CHF",
      });
      const kind = inv.kind ?? "initial";
      await louezDb.db.insert(louezDb.invoices).values({
        id,
        storeId: store,
        reservationId,
        customerId,
        type: kind === "credit_note" ? "credit_note" : "invoice",
        kind,
        number: `F-2031-${n}${i}`,
        issueDate: "2031-05-12",
        currency: "CHF",
        sellerSnapshot: {} as never,
        buyerSnapshot: {} as never,
        lines: [] as never,
        vatBreakdown: [] as never,
        totalExclTax: inv.total,
        totalTax: "0.00",
        totalInclTax: inv.total,
        en16931Snapshot: {} as never,
        documentId: `sia_document_${n}_00${i}`,
        processingRule: "b2c",
        transmissionStatus: "not_applicable",
      } as never);
      await louezDb.db.insert(louezDb.invoicePayments).values({
        id: `sia_invpay_${n}_0000${i}`,
        invoiceId: id,
        paymentId,
      });
    }
    return { reservationId, ids };
  }

  async function activity(reservationId: string) {
    return louezDb.db
      .select({
        metadata: louezDb.reservationActivity.metadata,
        userId: louezDb.reservationActivity.userId,
      })
      .from(louezDb.reservationActivity)
      .where(
        and(
          eq(louezDb.reservationActivity.reservationId, reservationId),
          eq(louezDb.reservationActivity.activityType, "note_updated"),
        ),
      );
  }

  test("Gutfall: one open invoice of a completed booking -- preview, then sent with the QR note", async () => {
    const { reservationId, ids } = await seed({
      invoices: [{ kind: "complementary", paymentStatus: "pending", total: "57.50" }],
    });
    const preview = await actions.getReservationInvoiceSendPreview(reservationId);
    assert.ok(!("error" in preview));
    assert.match(preview.recipient ?? "", /@sia\.test$/);
    assert.equal(preview.invoices.length, 1);
    assert.equal(preview.invoices[0]!.open, true);
    assert.equal(preview.invoices[0]!.totalInclTax, "57.50");

    const result = await actions.sendReservationInvoice(reservationId, ids[0]!);
    assert.ok("success" in result);
    assert.equal(result.number, preview.invoices[0]!.number);
    assert.equal(shared.sent.length, 1);
    const mail = shared.sent[0]!;
    assert.equal(mail.invoiceId, ids[0]);
    assert.equal(mail.texts.subject, `Rechnung ${result.number}`);
    assert.match(mail.texts.intro ?? "", /über CHF 57\.50/);
    assert.match(mail.texts.paymentNote ?? "", /Zahlbar per Überweisung mit dem QR-Zahlteil/);
    assert.match(mail.texts.paymentNote ?? "", /IBAN CH00/);
    const rows = await activity(reservationId);
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0]!.metadata, {
      templateId: "invoice",
      invoiceNumber: result.number,
      to: preview.recipient,
      open: true,
      status: "sent",
    });
    assert.equal(rows[0]!.userId, USER);
  });

  test("Gutfall: a paid invoice goes without a payment request; several invoices, the chosen one", async () => {
    const { reservationId, ids } = await seed({
      status: "confirmed",
      invoices: [
        { paymentStatus: "completed", total: "300.00" },
        { kind: "complementary", paymentStatus: "pending", total: "20.00" },
        { kind: "credit_note", paymentStatus: "completed", total: "10.00" },
      ],
    });
    const preview = await actions.getReservationInvoiceSendPreview(reservationId);
    assert.ok(!("error" in preview));
    assert.deepEqual(
      preview.invoices.map((row) => [row.kind, row.open]),
      [
        ["initial", false],
        ["complementary", true],
      ],
      "credit notes are not offered",
    );
    const result = await actions.sendReservationInvoice(reservationId, ids[0]!);
    assert.ok("success" in result);
    assert.equal(shared.sent[0]!.invoiceId, ids[0]);
    assert.equal(shared.sent[0]!.texts.paymentNote, undefined);
  });

  test("Schlechtfall: a customer without a deliverable address -- clear message, nothing sent", async () => {
    for (const email of ["+41790000000@phone.invalid", "jemand@beispiel.example"]) {
      const { reservationId, ids } = await seed({
        email,
        invoices: [{ paymentStatus: "pending", total: "57.50" }],
      });
      const preview = await actions.getReservationInvoiceSendPreview(reservationId);
      assert.ok(!("error" in preview));
      assert.equal(preview.recipient, null);
      assert.deepEqual(await actions.sendReservationInvoice(reservationId, ids[0]!), {
        error: "errors.customerWithoutEmail",
      });
      assert.deepEqual(await activity(reservationId), []);
    }
    assert.equal(shared.sent.length, 0);
  });

  test("Schlechtfall: another booking's invoice, a credit note, another store's booking: refused", async () => {
    const a = await seed({ invoices: [{ paymentStatus: "pending", total: "1.00" }] });
    const b = await seed({
      invoices: [{ kind: "credit_note", paymentStatus: "completed", total: "1.00" }],
    });
    const other = await seed({
      store: OTHER_STORE,
      invoices: [{ paymentStatus: "pending", total: "1.00" }],
    });
    assert.deepEqual(await actions.sendReservationInvoice(a.reservationId, b.ids[0]!), {
      error: "errors.invoiceNotFound",
    });
    assert.deepEqual(await actions.sendReservationInvoice(b.reservationId, b.ids[0]!), {
      error: "errors.invoiceNotFound",
    });
    assert.deepEqual(await actions.sendReservationInvoice(other.reservationId, other.ids[0]!), {
      error: "errors.reservationNotFound",
    });
    assert.equal(shared.sent.length, 0);
  });

  test("Schlechtfall: a member who may not write, or no mail server: nothing sent", async () => {
    const { reservationId, ids } = await seed({
      invoices: [{ paymentStatus: "pending", total: "1.00" }],
    });
    shared.role = "nowrite";
    assert.deepEqual(await actions.sendReservationInvoice(reservationId, ids[0]!), {
      error: "errors.unauthorized",
    });
    shared.role = "owner";
    shared.configured = false;
    assert.deepEqual(await actions.sendReservationInvoice(reservationId, ids[0]!), {
      error: "errors.emailSendFailed",
    });
    assert.equal(shared.sent.length, 0);
  });

  test("a failed send is reported and stands in the history as failed", async () => {
    const { reservationId, ids } = await seed({
      invoices: [{ paymentStatus: "pending", total: "1.00" }],
    });
    shared.mail = "failed";
    assert.deepEqual(await actions.sendReservationInvoice(reservationId, ids[0]!), {
      error: "errors.emailSendFailed",
    });
    const rows = await activity(reservationId);
    assert.equal(rows.length, 1);
    assert.equal((rows[0]!.metadata as { status: string }).status, "failed");
  });
});
