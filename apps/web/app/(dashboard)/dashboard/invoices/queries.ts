import { aliasedTable, and, between, eq, exists, sql } from "drizzle-orm";

import { customers, db, invoicePayments, invoices, payments, reservations } from "@louez/db";

import type { InvoiceListRow } from "@/lib/invoicing/invoice-list";

/** Obergrenze einer Seite. Ein Jahr Belege passt bequem darunter. */
export const INVOICE_LIST_LIMIT = 500;

/**
 * Die Ausgangsrechnungen eines Ladens im Zeitraum, mit Buchungsnummer und
 * Kundennamen. `issue_date` ist ein DATE, darum vergleicht die Abfrage gegen
 * Datumszeichenketten (JJJJ-MM-TT) und nicht gegen Zeitstempel -- sonst fiele
 * der letzte Tag des Zeitraums heraus.
 */
export async function getStoreInvoices(
  storeId: string,
  from: string,
  to: string,
): Promise<{ rows: InvoiceListRow[]; truncated: boolean }> {
  // Die Gutschrift, die den Beleg zurueckholt: eine Rechnung, deren
  // `preceding_invoice_id` auf ihn zeigt. Sie entscheidet, ob eine erstattete
  // Zahlung die Forderung aufhebt oder ob die Rechnung weiter bezahlt dasteht.
  const gutschrift = aliasedTable(invoices, "credit_note");
  const rows = await db
    .select({
      id: invoices.id,
      number: invoices.number,
      issueDate: sql<string>`date_format(${invoices.issueDate}, '%Y-%m-%d')`,
      type: invoices.type,
      currency: invoices.currency,
      totalExclTax: invoices.totalExclTax,
      totalTax: invoices.totalTax,
      totalInclTax: invoices.totalInclTax,
      reservationId: invoices.reservationId,
      reservationNumber: reservations.number,
      customerFirstName: customers.firstName,
      customerLastName: customers.lastName,
      customerCompanyName: customers.companyName,
      documentId: invoices.documentId,
      // Die Zahlung dahinter entscheidet ueber offen oder bezahlt. Eine
      // Rechnung traegt diesen Stand nicht selbst -- sie ist ein Beleg.
      paymentId: payments.id,
      paymentStatus: payments.status,
      paymentMethod: payments.method,
      hasCreditNote: exists(
        db
          .select({ eins: sql`1` })
          .from(gutschrift)
          .where(
            and(
              eq(gutschrift.precedingInvoiceId, invoices.id),
              eq(gutschrift.type, "credit_note"),
            ),
          ),
      ),
    })
    .from(invoices)
    .leftJoin(reservations, eq(reservations.id, invoices.reservationId))
    .leftJoin(customers, eq(customers.id, invoices.customerId))
    .leftJoin(invoicePayments, eq(invoicePayments.invoiceId, invoices.id))
    .leftJoin(payments, eq(payments.id, invoicePayments.paymentId))
    .where(and(eq(invoices.storeId, storeId), between(invoices.issueDate, from, to)))
    .limit(INVOICE_LIST_LIMIT + 1);

  const truncated = rows.length > INVOICE_LIST_LIMIT;

  return {
    truncated,
    rows: rows.slice(0, INVOICE_LIST_LIMIT).map((row) => ({
      id: row.id,
      number: row.number,
      issueDate: row.issueDate,
      type: row.type as InvoiceListRow["type"],
      currency: row.currency,
      totalExclTax: row.totalExclTax,
      totalTax: row.totalTax,
      totalInclTax: row.totalInclTax,
      reservationId: row.reservationId,
      reservationNumber: row.reservationNumber ?? null,
      // Firmenkunden tragen den Firmennamen, Privatkunden Vor- und Nachname.
      customerName:
        row.customerCompanyName?.trim() ||
        [row.customerFirstName, row.customerLastName].filter(Boolean).join(" ").trim() ||
        null,
      documentId: row.documentId ?? null,
      paymentId: row.paymentId ?? null,
      paymentStatus: row.paymentStatus ?? null,
      paymentMethod: row.paymentMethod ?? null,
      // MySQL liefert EXISTS als 0/1, nicht als Boolean.
      hasCreditNote: Boolean(row.hasCreditNote),
    })),
  };
}
