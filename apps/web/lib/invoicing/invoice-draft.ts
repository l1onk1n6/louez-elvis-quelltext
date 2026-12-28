/**
 * Der Entwurf einer Rechnung, wie ihn das Formular «Neue Rechnung» erfasst.
 *
 * Hintergrund: Im Werkzeug haengt jede Rechnung zwingend an einer Buchung
 * (`invoices.reservation_id` ist NOT NULL). Elvis soll davon nichts merken --
 * er fuellt ein Rechnungsformular aus, und darunter entstehen Buchung,
 * Zahlung und Rechnung in einem Zug. Am 11.12.2026 gemessen: eine Buchung
 * ausschliesslich aus freien Positionen ist moeglich (`items: []`,
 * `customItems: [...]`), sie reserviert kein Fahrzeug, belegt keinen Kalender
 * und traegt weder Kaution noch Kilometerpauschale.
 *
 * Reine Funktionen ohne Datenbank- und Netzzugriff.
 */

/** Zahlungsarten, die das Formular anbietet. Stripe bleibt dem Kundenweg. */
export type InvoicePaymentMethod = "transfer" | "cash" | "twint";

export type InvoiceDraftLine = {
  /** Was auf der Rechnung steht, z. B. «Tour 8 — 05.11.2026». */
  description: string;
  /** Menge, bei Touren die Kilometer. */
  quantity: number;
  /** Einzelpreis in Franken, z. B. 1.5. */
  unitPrice: number;
};

export type InvoiceDraft = {
  customerId?: string | null;
  lines: InvoiceDraftLine[];
  method: InvoicePaymentMethod;
  /** Ist das Geld schon da? Bei Ueberweisung meist nein. */
  alreadyPaid: boolean;
};

export type InvoiceDraftIssue =
  | "customer_required"
  | "no_lines"
  | "line_description_required"
  | "line_quantity_invalid"
  | "line_unit_price_invalid"
  | "total_not_positive";

/** Franken zu Rappen, kaufmaennisch gerundet. */
export function toCents(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100);
}

/** Zeilensumme in Rappen. Menge mal Einzelpreis, erst dann gerundet. */
export function lineTotalCents(line: InvoiceDraftLine): number {
  if (!Number.isFinite(line.quantity) || !Number.isFinite(line.unitPrice)) return 0;
  return Math.round(line.quantity * line.unitPrice * 100);
}

/** Summe aller Zeilen in Rappen. */
export function draftTotalCents(lines: readonly InvoiceDraftLine[]): number {
  return lines.reduce((sum, line) => sum + lineTotalCents(line), 0);
}

/**
 * Alles, was den Entwurf unbrauchbar macht -- vollstaendig, nicht nur der
 * erste Fund, damit das Formular alle Felder auf einmal markieren kann.
 */
export function validateInvoiceDraft(draft: InvoiceDraft): InvoiceDraftIssue[] {
  const issues: InvoiceDraftIssue[] = [];
  if (!draft.customerId || draft.customerId.trim().length === 0) {
    issues.push("customer_required");
  }
  if (draft.lines.length === 0) {
    issues.push("no_lines");
    return issues;
  }
  for (const line of draft.lines) {
    if (line.description.trim().length === 0) {
      if (!issues.includes("line_description_required")) issues.push("line_description_required");
    }
    if (!Number.isFinite(line.quantity) || line.quantity <= 0) {
      if (!issues.includes("line_quantity_invalid")) issues.push("line_quantity_invalid");
    }
    // Ein Einzelpreis von 0 ist erlaubt (Gratisposition), ein negativer nicht:
    // ein Abzug gehoert auf eine Gutschrift, nicht in eine Rechnung.
    if (!Number.isFinite(line.unitPrice) || line.unitPrice < 0) {
      if (!issues.includes("line_unit_price_invalid")) issues.push("line_unit_price_invalid");
    }
  }
  if (issues.length === 0 && draftTotalCents(draft.lines) <= 0) {
    issues.push("total_not_positive");
  }
  return issues;
}

export type PaymentIntent = {
  method: InvoicePaymentMethod;
  /**
   * `completed` = Geld ist da. `pending` = Rechnung gestellt, Forderung offen.
   * Der Rechnungsdienst verrechnet eine offene Mietzahlung, sobald die Buchung
   * abgeschlossen ist -- genau dieser Fall.
   */
  status: "completed" | "pending";
};

/**
 * Welche Zahlung zur Rechnung gehoert. Bar und TWINT heissen: das Geld lag auf
 * dem Tisch. Eine Ueberweisung ist erst bezahlt, wenn sie eingetroffen ist --
 * darum ist dort «offen» die Vorgabe und nicht die Ausnahme.
 */
export function resolvePaymentIntent(draft: Pick<InvoiceDraft, "method" | "alreadyPaid">): PaymentIntent {
  return { method: draft.method, status: draft.alreadyPaid ? "completed" : "pending" };
}

/**
 * Die freien Positionen fuer `createManualReservation`. Die Beschreibung
 * wandert mit, damit auf der Rechnung steht, wie sich der Betrag ergibt.
 */
export function toCustomItems(lines: readonly InvoiceDraftLine[]): Array<{
  name: string;
  description: string;
  unitPrice: number;
  deposit: number;
  quantity: number;
  pricingMode: "day";
}> {
  return lines.map((line) => ({
    name: line.description.trim(),
    description: "",
    unitPrice: line.unitPrice,
    deposit: 0,
    quantity: Math.round(line.quantity),
    pricingMode: "day" as const,
  }));
}

/** Eine neue leere Zeile, vorbelegt mit dem Chauffeur-Satz. */
export const CHAUFFEUR_RATE_PER_KM = 1.5;

export function emptyLine(): InvoiceDraftLine {
  return { description: "", quantity: 1, unitPrice: CHAUFFEUR_RATE_PER_KM };
}
