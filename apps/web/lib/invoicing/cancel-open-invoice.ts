import "server-only";

import { renderToBuffer } from "@react-pdf/renderer";
import { and, eq, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";

import { documents, invoicePayments, invoices, payments, reservations, storeLegalProfiles, type Transaction } from "@louez/db";

import { getLocaleFromCountry } from "@/lib/email/i18n";
import { InvoiceDocument } from "@/lib/pdf/invoice";
import { getPdfStoreLogo } from "@/lib/pdf/store-logo";
import { formatStoreDate } from "@/lib/utils/store-date";

import { buildCreditNoteSnapshots } from "./core";
import { claimInvoiceNumber } from "./sequence";
import { getTwintInvoiceBalance } from "./twint-rental-ledger";

/**
 * Storniert eine offene Rechnung mit einer echten Gutschrift.
 *
 * Warum es das gibt: Eine ausgestellte Rechnung wird nicht geloescht. Die
 * Nummer ist aus der Folge gezogen, und eine Luecke darin kann niemand mehr
 * erklaeren. Der richtige Weg ist eine Gutschrift mit Bezug auf das Original.
 *
 * Der Ablauf ist derselbe wie in `cancelTwintRentalReceivable` -- dort gab es
 * ihn schon, nur fest an eine TWINT-Zahlungsanfrage gebunden. Hier nimmt er
 * eine beliebige Rechnung entgegen.
 *
 * `getTwintInvoiceBalance` traegt TWINT nur im Namen: die Funktion bekommt
 * eine Rechnung und rechnet Gesamtbetrag minus bestehende Gutschriften minus
 * bereits bezahlte, verknuepfte Zahlungen. Das gilt fuer jede Rechnung.
 *
 * Nach der Gutschrift werden die noch offenen Zahlungen storniert, die an
 * dieser Rechnung haengen -- ueber die Verknuepfungstabelle, nicht ueber eine
 * Zahlungsart. Reihenfolge beachten: zuerst die Gutschrift, dann die
 * Zahlungen. Umgekehrt stuende der offene Saldo auf null und die Gutschrift
 * fiele aus.
 */
export async function cancelOpenInvoice(
  tx: Transaction,
  storeId: string,
  invoiceId: string,
  now: Date,
): Promise<{ creditNoteNumber: string; amount: string } | { skipped: "not_found" | "not_an_invoice" | "nothing_open" }> {
  const original = await tx.query.invoices.findFirst({
    where: and(eq(invoices.id, invoiceId), eq(invoices.storeId, storeId)),
  });
  if (!original) return { skipped: "not_found" };
  if (original.type !== "invoice") return { skipped: "not_an_invoice" };

  const { openCents } = await getTwintInvoiceBalance(tx, original);
  if (openCents <= 0) return { skipped: "nothing_open" };

  const [reservation, legalProfile] = await Promise.all([
    tx.query.reservations.findFirst({
      where: and(eq(reservations.id, original.reservationId), eq(reservations.storeId, storeId)),
      with: { store: true, customer: true, items: true },
    }),
    tx.query.storeLegalProfiles.findFirst({ where: eq(storeLegalProfiles.storeId, storeId) }),
  ]);
  if (!reservation || !legalProfile) {
    throw new Error("Storno-Gutschrift: Rechnungsprofil des Betriebs fehlt");
  }

  const timezone = reservation.store.settings?.timezone;
  const issueDate = formatStoreDate(now, timezone, "yyyy-MM-dd", "en");
  const number = await claimInvoiceNumber(tx, storeId, "credit_note", Number(issueDate.slice(0, 4)));
  const amount = (openCents / 100).toFixed(2);
  const precedingInvoice = { number: original.number, issueDate: original.issueDate };

  const snapshot = buildCreditNoteSnapshots(
    {
      seller: original.sellerSnapshot,
      buyer: original.buyerSnapshot,
      lines: original.lines,
      vatBreakdown: original.vatBreakdown,
      processingRule: original.processingRule,
    },
    { reservation, items: reservation.items, store: reservation.store, legalProfile, customer: reservation.customer },
    { number, issueDate, currency: original.currency, type: "credit_note", amountInclTax: amount, precedingInvoice },
  );

  const locale = legalProfile.country === "CH" ? "de" : getLocaleFromCountry(legalProfile.country);
  const logo = await getPdfStoreLogo(reservation.store);
  const pdf = await renderToBuffer(
    InvoiceDocument({
      number,
      issueDate,
      currency: original.currency,
      type: "credit_note",
      locale,
      primaryColor: reservation.store.theme?.primaryColor,
      logoUrl: logo,
      seller: snapshot.seller,
      buyer: snapshot.buyer,
      lines: snapshot.lines,
      vatBreakdown: snapshot.vatBreakdown,
      totals: snapshot.totals,
      processingRule: snapshot.processingRule,
      payment: null,
      precedingInvoice,
      rentalPeriod: {
        timezone,
        agreedStart: reservation.startDate,
        agreedEnd: reservation.endDate,
        actualStart: reservation.pickedUpAt,
        actualEnd: reservation.returnedAt,
      },
    }),
  );

  const documentId = nanoid();
  await tx.insert(documents).values({
    id: documentId,
    reservationId: original.reservationId,
    type: "invoice",
    number,
    fileName: "Gutschrift-" + number + ".pdf",
    fileUrl: "data:application/pdf;base64," + pdf.toString("base64"),
  });

  const transmissionStatus = original.transmissionStatus === "not_applicable" ? "not_applicable" : "pending";
  await tx.insert(invoices).values({
    id: nanoid(),
    storeId,
    reservationId: original.reservationId,
    customerId: original.customerId,
    type: "credit_note",
    kind: "credit_note",
    number,
    issueDate,
    currency: original.currency,
    sellerSnapshot: snapshot.seller,
    buyerSnapshot: snapshot.buyer,
    lines: snapshot.lines,
    vatBreakdown: snapshot.vatBreakdown,
    ...snapshot.totals,
    en16931Snapshot: snapshot.en16931,
    documentId,
    precedingInvoiceId: original.id,
    processingRule: snapshot.processingRule,
    transmissionStatus,
    nextAttemptAt: transmissionStatus === "pending" ? now : null,
  });

  // Die noch offenen Zahlungen dieser Rechnung schliessen. Verknuepft wird
  // ueber invoicePayments -- so trifft es genau die Forderung, die storniert
  // wurde, und keine fremde Zahlung derselben Reservierung.
  const verknuepfte = await tx
    .select({ paymentId: invoicePayments.paymentId })
    .from(invoicePayments)
    .where(eq(invoicePayments.invoiceId, original.id));
  const ids = verknuepfte.map((row) => row.paymentId);
  if (ids.length > 0) {
    await tx
      .update(payments)
      .set({ status: "cancelled", updatedAt: now })
      .where(and(inArray(payments.id, ids), eq(payments.status, "pending")));
  }

  return { creditNoteNumber: number, amount };
}
