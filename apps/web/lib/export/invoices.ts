import "server-only";

import { db, documents, invoicePayments, invoices, payments, reservations } from "@louez/db";
import { and, asc, between, eq, exists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/mysql-core";
import { strToU8, Zip, ZipPassThrough } from "fflate";

import { settlementOf } from "@/lib/invoicing/invoice-list";
import { decodeStoredInvoicePdf, safePdfFileName } from "@/lib/invoicing/util.pdf-response";
import { generateCsv } from "./csv";

const referenceInvoices = alias(invoices, "reference_invoices");
const creditNotes = alias(invoices, "credit_notes");

/**
 * Every invoice and credit note of the period by issue date -- rental invoices and free invoices
 * (Formular «Neue Rechnung», reservation source `invoice`) alike: one number series, no filter on
 * the reservation. v3 (G8b): with the settlement (bezahlt/offen/storniert) the accountant asked for.
 */
export async function queryInvoiceExport(storeId: string, startDate: string, endDate: string) {
  const rows = await db.select({
    id: invoices.id,
    documentId: invoices.documentId,
    reservationId: invoices.reservationId,
    reservationNumber: reservations.number,
    number: invoices.number,
    referenceNumber: referenceInvoices.number,
    issueDate: invoices.issueDate,
    type: invoices.type,
    buyer: invoices.buyerSnapshot,
    currency: invoices.currency,
    net: invoices.totalExclTax,
    tax: invoices.totalTax,
    gross: invoices.totalInclTax,
    vat: invoices.vatBreakdown,
    paymentStatus: payments.status,
    hasCreditNote: exists(
      db.select({ eins: sql`1` }).from(creditNotes)
        .where(and(eq(creditNotes.precedingInvoiceId, invoices.id), eq(creditNotes.type, "credit_note"))),
    ),
  }).from(invoices)
    .leftJoin(reservations, and(eq(reservations.id, invoices.reservationId), eq(reservations.storeId, storeId)))
    .leftJoin(referenceInvoices, and(eq(referenceInvoices.id, invoices.precedingInvoiceId), eq(referenceInvoices.storeId, storeId)))
    .leftJoin(invoicePayments, eq(invoicePayments.invoiceId, invoices.id))
    .leftJoin(payments, eq(payments.id, invoicePayments.paymentId))
    .where(and(eq(invoices.storeId, storeId), between(invoices.issueDate, startDate, endDate)))
    .orderBy(asc(invoices.issueDate), asc(invoices.number));
  // A receipt linked to two payments would come twice through the join: one line per receipt.
  const seen = new Set<string>();
  return rows.filter((row) => (seen.has(row.id) ? false : (seen.add(row.id), true)));
}

/** The settlement as the invoice list shows it, in words for the accountant. */
export function invoiceExportStatus(row: { type: string; paymentStatus: string | null; hasCreditNote: unknown }): string {
  if (row.type === "credit_note") return "Gutschrift";
  if (row.hasCreditNote) return "storniert (Gutschrift)";
  const settlement = settlementOf({
    type: "invoice", paymentStatus: row.paymentStatus, hasCreditNote: Boolean(row.hasCreditNote),
  } as Parameters<typeof settlementOf>[0]);
  return settlement === "paid" ? "bezahlt" : settlement === "open" ? "offen" : settlement === "refunded" ? "erstattet" : "unbekannt";
}

async function readInvoicePdf(documentId: string, reservationId: string): Promise<Buffer | null> {
  const [document] = await db.select({ fileUrl: documents.fileUrl }).from(documents)
    .where(and(eq(documents.id, documentId), eq(documents.reservationId, reservationId), eq(documents.type, "invoice")))
    .limit(1);
  return decodeStoredInvoicePdf(document?.fileUrl);
}

type InvoiceRow = Awaited<ReturnType<typeof queryInvoiceExport>>[number];

const HEADERS = [
  "Belegdatum", "Belegnummer", "Belegart", "Referenzbeleg", "Reservierungsnummer",
  "Kunde", "Land", "Währung", "Netto", "MwSt.", "Brutto", "Status", "PDF-Datei", "PDF-Status",
];
const VAT_HEADERS = ["Belegdatum", "Belegnummer", "Währung", "MwSt.-Satz (%)", "Steuerbasis", "MwSt."];

function textCell(value: string | null | undefined): string {
  const text = value ?? "";
  return /^\s*[=+\-@]|^[\t\r\n]/.test(text) ? "'" + text : text;
}

function signedAmount(value: string, credit: boolean): string {
  if (credit && Number(value) !== 0) return "-" + value.replace(/^-/, "");
  return value;
}

export function createInvoiceArchive(
  invoicesToExport: InvoiceRow[],
  loadPdf = readInvoicePdf,
): ReadableStream<Uint8Array> {
  const rows: string[][] = [];
  const vatRows: string[][] = [];
  const missing: string[] = [];
  const fileNames = new Set<string>();
  let cursor = 0;
  let archive: Zip;
  let stopped = false;

  function addFile(name: string, bytes: Uint8Array) {
    const entry = new ZipPassThrough(name);
    archive.add(entry);
    entry.push(bytes, true);
  }

  return new ReadableStream({
    start(controller) {
      archive = new Zip((error, chunk, final) => {
        if (stopped) return;
        if (error) {
          stopped = true;
          controller.error(error);
          return;
        }
        controller.enqueue(chunk);
        if (final) controller.close();
      });
    },
    async pull(controller) {
      if (stopped) return;
      try {
        // Read one PDF at a time. The stream drains this entry before loading the next.
        while (cursor < invoicesToExport.length) {
          const invoice = invoicesToExport[cursor++];
          const pdf = await loadPdf(invoice.documentId, invoice.reservationId);
          if (stopped) return;
          const credit = invoice.type === "credit_note";
          const type = credit ? "Gutschrift" : "Rechnung";
          const fileBase = safePdfFileName(type + "-" + invoice.number + ".pdf");
          const name = fileNames.has(fileBase) ? safePdfFileName(type + "-" + invoice.number + "-" + invoice.id + ".pdf") : fileBase;
          const path = pdf ? "PDF/" + name : "";
          if (!pdf) missing.push(invoice.number);
          const buyer = invoice.buyer.companyName ||
            [invoice.buyer.firstName, invoice.buyer.lastName].filter(Boolean).join(" ");
          rows.push([
            invoice.issueDate, textCell(invoice.number), type, textCell(invoice.referenceNumber),
            textCell(invoice.reservationNumber), textCell(buyer), textCell(invoice.buyer.address?.country),
            textCell(invoice.currency), signedAmount(invoice.net, credit), signedAmount(invoice.tax, credit),
            signedAmount(invoice.gross, credit), invoiceExportStatus(invoice), path, pdf ? "Vorhanden" : "Fehlt oder ist ungültig",
          ]);
          for (const breakdown of invoice.vat) {
            vatRows.push([
              invoice.issueDate, textCell(invoice.number), textCell(invoice.currency), breakdown.taxRate,
              signedAmount(breakdown.taxableAmount, credit), signedAmount(breakdown.taxAmount, credit),
            ]);
          }
          if (pdf) {
            fileNames.add(name);
            addFile(path, pdf);
            return;
          }
        }

        addFile("Rechnungsuebersicht.csv", strToU8(generateCsv(HEADERS, rows, ";")));
        addFile("MwSt-Uebersicht.csv", strToU8(generateCsv(VAT_HEADERS, vatRows, ";")));
        if (missing.length) {
          addFile("Fehlende-PDFs.txt", strToU8(
            ["Für diese Belege ist kein gültiges PDF gespeichert:", ...missing].join("\r\n"),
          ));
        }
        if (!rows.length) {
          addFile("Hinweis.txt", strToU8("Im gewählten Zeitraum wurden keine Rechnungen oder Gutschriften ausgestellt."));
        }
        archive.end();
      } catch (error) {
        stopped = true;
        archive.terminate();
        controller.error(error);
      }
    },
    cancel() {
      stopped = true;
      archive.terminate();
    },
  });
}
