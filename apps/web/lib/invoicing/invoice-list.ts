/**
 * Die Liste der eigenen Rechnungen fuer den Reiter «Rechnungen».
 *
 * Bis zum 11.12.2026 gab es keine Uebersicht der Ausgangsrechnungen: sie lagen
 * nur innerhalb der jeweiligen Buchung und im Export unter Einstellungen.
 * Elvis und der Treuhaender brauchen aber einen Ort, an dem alle Belege
 * stehen.
 *
 * Reine Funktionen ohne Datenbank- und Netzzugriff, damit sie vollstaendig
 * durchgerechnet werden koennen. Die Seite holt die Zeilen und reicht sie hier
 * hinein.
 */

/** Belegarten, wie die Datenbank sie fuehrt. */
export type InvoiceDocumentType = "invoice" | "credit_note";

export type InvoiceListRow = {
  id: string;
  number: string;
  /** `issue_date`, als ISO-Datum ohne Zeit (JJJJ-MM-TT). */
  issueDate: string;
  type: InvoiceDocumentType;
  currency: string;
  totalExclTax: string;
  totalTax: string;
  totalInclTax: string;
  /** Die Buchung, an der der Beleg haengt -- im Datenmodell immer vorhanden. */
  reservationId: string;
  reservationNumber: string | null;
  customerName: string | null;
  /** Null, wenn zum Beleg (noch) kein PDF gespeichert ist. */
  documentId: string | null;
  /** Die Zahlung hinter dem Beleg; sie traegt den Stand offen/bezahlt. */
  paymentId?: string | null;
  paymentStatus?: string | null;
  paymentMethod?: string | null;
  /**
   * Ob zu diesem Beleg eine Gutschrift ausgestellt wurde (eine Rechnung mit
   * `preceding_invoice_id` auf diesen Beleg). Sie entscheidet, was eine
   * erstattete Zahlung bedeutet -- siehe `settlementOf`.
   */
  hasCreditNote?: boolean;
};

/**
 * Offen heisst: Rechnung gestellt, Geld noch nicht eingetroffen.
 * Erstattet heisst: die Forderung ist zurueckgenommen -- das ist weder bezahlt
 * noch offen und darf nicht als das eine oder andere gezaehlt werden.
 */
export type InvoiceSettlement = "paid" | "open" | "refunded" | "unknown";

/**
 * Der Zahlungsstand eines Belegs. Eine Gutschrift gilt nie als offene
 * Forderung -- sie ist das Gegenteil davon.
 */
export function settlementOf(row: InvoiceListRow): InvoiceSettlement {
  if (row.type === "credit_note") return "paid";
  if (row.paymentStatus === "completed") return "paid";
  if (row.paymentStatus === "pending") return "open";
  // Eine erstattete Kartenzahlung allein nimmt die Forderung nicht zurueck.
  // Zurueckgenommen wird sie durch die Gutschrift -- so fuehrt diese Anlage es
  // ueberall sonst: ein Storno erzeugt eine Gutschrift mit
  // `preceding_invoice_id`, und der Rest der Anwendung zaehlt eine erstattete
  // Zahlung weiterhin als eingenommen (getSettledPaymentAmount). Ohne
  // Gutschrift steht die Rechnung also bezahlt da -- genau der Fall vom
  // 11.12.2026, in dem der Kunde die Karte zurueckerstattet bekam und
  // stattdessen bar bezahlte. Haengt eine Gutschrift am Beleg, ist er weder
  // bezahlt noch offen.
  if (row.paymentStatus === "refunded") return row.hasCreditNote ? "refunded" : "paid";
  return "unknown";
}

export type InvoiceListEntry = InvoiceListRow & {
  /** Gutschriften zaehlen negativ, damit die Summe unten stimmt. */
  signedInclTaxCents: number;
  /** Adresse des PDFs, oder null wenn keines vorliegt. */
  pdfHref: string | null;
  settlement: InvoiceSettlement;
};

export type InvoiceListTotals = {
  count: number;
  invoiceCount: number;
  creditNoteCount: number;
  /** Summe brutto in Rappen, Gutschriften abgezogen. */
  netInclTaxCents: number;
  /** Summe der Steuerbetraege in Rappen, Gutschriften abgezogen. */
  netTaxCents: number;
  /** Belege ohne gespeichertes PDF -- offen benannt statt stillschweigend. */
  missingPdfCount: number;
  currency: string | null;
  /** Zahl der offenen Forderungen und ihre Summe in Rappen. */
  openCount: number;
  openInclTaxCents: number;
};

/** Franken-Zeichenkette zu Rappen. Unbrauchbares gilt als 0. */
export function toCents(value: string | null | undefined): number {
  const parsed = Number.parseFloat((value ?? "").replace(",", "."));
  if (!Number.isFinite(parsed)) return 0;
  return Math.round(parsed * 100);
}

/**
 * Adresse des Rechnungs-PDFs. Die bestehende Route haengt an der Buchung,
 * nicht an der Rechnung allein -- im Datenmodell hat jede Rechnung eine.
 */
export function invoicePdfHref(row: Pick<InvoiceListRow, "reservationId" | "id" | "documentId">): string | null {
  if (!row.documentId) return null;
  return `/api/reservations/${row.reservationId}/invoices/${row.id}`;
}

/** Eine Zeile um die abgeleiteten Felder ergaenzen. */
export function toInvoiceListEntry(row: InvoiceListRow): InvoiceListEntry {
  const gross = toCents(row.totalInclTax);
  const sign = row.type === "credit_note" ? -1 : 1;
  // Eine Gutschrift kann ihren Betrag schon negativ fuehren; dann nicht
  // zweimal das Vorzeichen drehen.
  const signedInclTaxCents = gross === 0 ? 0 : sign * Math.abs(gross);
  return { ...row, signedInclTaxCents, pdfHref: invoicePdfHref(row), settlement: settlementOf(row) };
}

/**
 * Die Zeilen fuer die Anzeige: neueste zuerst, bei gleichem Datum die hoehere
 * Belegnummer oben -- die Nummer ist fortlaufend, also die verlaesslichere
 * Reihenfolge innerhalb eines Tages.
 */
export function buildInvoiceList(rows: readonly InvoiceListRow[]): InvoiceListEntry[] {
  return rows
    .map(toInvoiceListEntry)
    .sort((a, b) => {
      if (a.issueDate !== b.issueDate) return a.issueDate < b.issueDate ? 1 : -1;
      return a.number < b.number ? 1 : -1;
    });
}

/** Summen unter der Liste. */
export function summarizeInvoiceList(entries: readonly InvoiceListEntry[]): InvoiceListTotals {
  const currencies = new Set(entries.map((entry) => entry.currency).filter(Boolean));
  return {
    count: entries.length,
    invoiceCount: entries.filter((entry) => entry.type === "invoice").length,
    creditNoteCount: entries.filter((entry) => entry.type === "credit_note").length,
    netInclTaxCents: entries.reduce((sum, entry) => sum + entry.signedInclTaxCents, 0),
    netTaxCents: entries.reduce((sum, entry) => {
      const tax = Math.abs(toCents(entry.totalTax));
      return sum + (entry.type === "credit_note" ? -tax : tax);
    }, 0),
    missingPdfCount: entries.filter((entry) => !entry.pdfHref).length,
    currency: currencies.size === 1 ? [...currencies][0] : null,
    openCount: entries.filter((entry) => entry.settlement === "open").length,
    openInclTaxCents: entries
      .filter((entry) => entry.settlement === "open")
      .reduce((sum, entry) => sum + entry.signedInclTaxCents, 0),
  };
}

/**
 * Der Zeitraum der Liste. Ohne Angabe das laufende Jahr -- nicht «alles»,
 * damit die Seite auch nach Jahren nicht unbegrenzt waechst, und weil der
 * Treuhaender ohnehin je Jahr rechnet.
 */
export function resolveInvoicePeriod(
  params: { from?: string | null; to?: string | null },
  today: Date,
): { from: string; to: string } {
  const jahr = today.getUTCFullYear();
  const istDatum = (value: string | null | undefined): value is string =>
    typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);

  const from = istDatum(params.from) ? params.from : `${jahr}-01-01`;
  const to = istDatum(params.to) ? params.to : `${jahr}-12-31`;
  // Verdrehte Eingaben werden getauscht statt abgewiesen: eine leere Liste
  // waere hier eine Falschaussage ueber den Bestand.
  return from <= to ? { from, to } : { from: to, to: from };
}
