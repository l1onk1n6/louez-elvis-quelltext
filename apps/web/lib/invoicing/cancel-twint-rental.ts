import "server-only";

import { renderToBuffer } from "@react-pdf/renderer";
import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";

import { documents, invoices, payments, reservations, storeLegalProfiles, type Transaction } from "@louez/db";

import { getLocaleFromCountry } from "@/lib/email/i18n";
import { InvoiceDocument } from "@/lib/pdf/invoice";
import { getPdfStoreLogo } from "@/lib/pdf/store-logo";
import { formatStoreDate } from "@/lib/utils/store-date";

import { buildCreditNoteSnapshots } from "./core";
import { claimInvoiceNumber } from "./sequence";
import { findTwintInvoice, getTwintInvoiceBalance, twintRentalRequestFilter } from "./twint-rental-ledger";

/** Cancels the unpaid amount. Money already received can be refunded separately. */
export async function cancelTwintRentalReceivable(tx: Transaction, storeId: string, reservationId: string, now: Date) {
  const match = await findTwintInvoice(tx, storeId, reservationId);
  if (match) {
    const { openCents } = await getTwintInvoiceBalance(tx, match.invoice);
    if (openCents > 0) {
      const original = match.invoice;
      const [reservation, legalProfile] = await Promise.all([
        tx.query.reservations.findFirst({
          where: and(eq(reservations.id, reservationId), eq(reservations.storeId, storeId)),
          with: { store: true, customer: true, items: true },
        }),
        tx.query.storeLegalProfiles.findFirst({ where: eq(storeLegalProfiles.storeId, storeId) }),
      ]);
      if (!reservation || !legalProfile) throw new Error("TWINT cancellation credit note is missing its billing profile");
      const timezone = reservation.store.settings?.timezone;
      const issueDate = formatStoreDate(now, timezone, "yyyy-MM-dd", "en");
      const number = await claimInvoiceNumber(tx, storeId, "credit_note", Number(issueDate.slice(0, 4)));
      const amount = (openCents / 100).toFixed(2);
      const precedingInvoice = { number: original.number, issueDate: original.issueDate };
      const snapshot = buildCreditNoteSnapshots({
        seller: original.sellerSnapshot, buyer: original.buyerSnapshot,
        lines: original.lines, vatBreakdown: original.vatBreakdown, processingRule: original.processingRule,
      }, { reservation, items: reservation.items, store: reservation.store, legalProfile, customer: reservation.customer }, {
        number, issueDate, currency: original.currency, type: "credit_note", amountInclTax: amount, precedingInvoice,
      });
      const locale = legalProfile.country === "CH" ? "de" : getLocaleFromCountry(legalProfile.country);
      const logo = await getPdfStoreLogo(reservation.store);
      const pdf = await renderToBuffer(InvoiceDocument({
        number, issueDate, currency: original.currency, type: "credit_note", locale,
        primaryColor: reservation.store.theme?.primaryColor, logoUrl: logo,
        seller: snapshot.seller, buyer: snapshot.buyer, lines: snapshot.lines, vatBreakdown: snapshot.vatBreakdown,
        totals: snapshot.totals, processingRule: snapshot.processingRule,
        payment: null, precedingInvoice,
        rentalPeriod: { timezone, agreedStart: reservation.startDate, agreedEnd: reservation.endDate,
          actualStart: reservation.pickedUpAt, actualEnd: reservation.returnedAt },
      }));
      const documentId = nanoid();
      await tx.insert(documents).values({
        id: documentId, reservationId, type: "invoice", number,
        fileName: "Gutschrift-" + number + ".pdf", fileUrl: "data:application/pdf;base64," + pdf.toString("base64"),
      });
      const transmissionStatus = original.transmissionStatus === "not_applicable" ? "not_applicable" : "pending";
      await tx.insert(invoices).values({
        id: nanoid(), storeId, reservationId, customerId: original.customerId, type: "credit_note", kind: "credit_note",
        number, issueDate, currency: original.currency, sellerSnapshot: snapshot.seller, buyerSnapshot: snapshot.buyer,
        lines: snapshot.lines, vatBreakdown: snapshot.vatBreakdown, ...snapshot.totals,
        en16931Snapshot: snapshot.en16931, documentId, precedingInvoiceId: original.id,
        processingRule: snapshot.processingRule, transmissionStatus, nextAttemptAt: transmissionStatus === "pending" ? now : null,
      });
    }
  }
  await tx.update(payments).set({ status: "cancelled", updatedAt: now })
    .where(and(twintRentalRequestFilter(reservationId), eq(payments.status, "pending")));
}
