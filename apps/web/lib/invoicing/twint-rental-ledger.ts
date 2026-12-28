import "server-only";

import { and, eq, inArray, isNull } from "drizzle-orm";
import { nanoid } from "nanoid";
import { invoicePayments, invoices, payments, type Transaction } from "@louez/db";

import { getRentalPaid } from "@/lib/reservations/util.payment-status";

export const SELF_SERVICE_RENTAL_PAYMENT_NOTE = "Zahlungsart durch den Kunden bei der eigenständigen Anmietung gewählt";

export function twintRentalRequestFilter(reservationId: string) {
  return and(eq(payments.reservationId, reservationId), eq(payments.type, "rental"),
    eq(payments.method, "twint"), eq(payments.notes, SELF_SERVICE_RENTAL_PAYMENT_NOTE),
    eq(payments.currency, "CHF"), isNull(payments.paidAt), isNull(payments.refundOfPaymentId),
    inArray(payments.status, ["pending", "cancelled"]));
}

export async function findTwintInvoice(tx: Transaction, storeId: string, reservationId: string) {
  const [match] = await tx.select({ invoice: invoices, requestId: payments.id, requestStatus: payments.status })
    .from(invoices)
    .innerJoin(invoicePayments, eq(invoicePayments.invoiceId, invoices.id))
    .innerJoin(payments, eq(payments.id, invoicePayments.paymentId))
    .where(and(eq(invoices.storeId, storeId), eq(invoices.reservationId, reservationId),
      eq(invoices.type, "invoice"), twintRentalRequestFilter(reservationId))).limit(1);
  return match ?? null;
}

export async function getTwintInvoiceBalance(tx: Transaction, invoice: { id: string; storeId: string; reservationId: string; currency: string; totalInclTax: string }) {
  const [creditNotes, links, ledger] = await Promise.all([
    tx.select({ id: invoices.id, amount: invoices.totalInclTax, refundId: invoicePayments.paymentId })
      .from(invoices).leftJoin(invoicePayments, eq(invoicePayments.invoiceId, invoices.id)).where(and(
      eq(invoices.precedingInvoiceId, invoice.id), eq(invoices.storeId, invoice.storeId),
      eq(invoices.reservationId, invoice.reservationId), eq(invoices.type, "credit_note"), eq(invoices.currency, invoice.currency),
    )),
    tx.select({ paymentId: invoicePayments.paymentId }).from(invoicePayments).where(eq(invoicePayments.invoiceId, invoice.id)),
    tx.query.payments.findMany({
      where: and(eq(payments.reservationId, invoice.reservationId), eq(payments.currency, invoice.currency)),
      columns: { id: true, type: true, status: true, amount: true, refundOfPaymentId: true, stripeRefundId: true,
        stripePaymentIntentId: true, stripeCheckoutSessionId: true },
    }),
  ]);
  const paymentIds = new Set(links.map((link) => link.paymentId));
  const documentedRefunds = new Set(creditNotes.map((note) => note.refundId));
  const paid = getRentalPaid(ledger.filter((row) => paymentIds.has(row.id) ||
    (row.refundOfPaymentId && paymentIds.has(row.refundOfPaymentId) && documentedRefunds.has(row.id))));
  const creditAmounts = new Map(creditNotes.map((note) => [note.id, Math.round(Number(note.amount) * 100)]));
  const creditsInCents = [...creditAmounts.values()].reduce((sum, amount) => sum + amount, 0);
  const openCents = Math.max(0, Math.round(Number(invoice.totalInclTax) * 100) - creditsInCents - Math.round(paid * 100));
  return { openCents };
}

export async function attachTwintRentalReceipt(tx: Transaction, storeId: string, reservationId: string, paymentId: string, amount: number) {
  const match = await findTwintInvoice(tx, storeId, reservationId);
  if (!match) return null;
  const { openCents } = await getTwintInvoiceBalance(tx, match.invoice);
  const amountCents = Math.round(amount * 100);
  if (amountCents <= 0 || amountCents > openCents) return null;
  await tx.insert(invoicePayments).values({ id: nanoid(), invoiceId: match.invoice.id, paymentId });
  if (amountCents === openCents && match.requestStatus === "pending") {
    await tx.update(payments).set({ status: "cancelled", updatedAt: new Date() }).where(eq(payments.id, match.requestId));
  }
  return match.invoice;
}
