/**
 * Banküberweisung = der Kunde zahlt NOCH (Stefan 22.12.2026, 19:45).
 *
 * Befund live (Buchung 2026-0041 / F-2026-00039): bei der Abholung wurde
 * «Zahlung: Banküberweisung» erfasst, obwohl das Geld erst kommen sollte. Die
 * Zahlung stand damit als eingegangen da, die Rechnung als bezahlt -- und eine
 * bezahlte Rechnung bekommt keinen QR-Zahlteil (`brauchtZahlteil`). Der Kunde
 * hatte nichts, womit er hätte überweisen können.
 *
 * Regel ab v3: eine Mietzahlung per Überweisung, von Hand erfasst, ist eine
 * OFFENE Forderung (`pending`, kein Zahlungsdatum). Ihre Rechnung entsteht
 * sofort und trägt den QR-Zahlteil. Bezahlt wird sie erst mit «Zahlung
 * eingegangen» (Buchung oder Rechnungsliste); erst dann gibt es ein
 * Zahlungsdatum. Bar, TWINT und Karte bleiben sofort bezahlt.
 *
 * Reine Funktionen ohne Datenbank, damit sie vollständig geprüft werden können.
 */

/** Ab so vielen Tagen seit dem Rechnungsdatum steht der Hinweis «Erinnerung senden». */
export const TRANSFER_REMINDER_DAYS = 10;

/** Notiz an der offenen Zahlung, wenn das Formular keine eigene mitgibt. */
export const OPEN_TRANSFER_NOTE =
  "Überweisung erwartet: Rechnung mit QR-Zahlteil gestellt, Zahlung noch nicht eingegangen.";

/**
 * Der Stand, den eine von Hand erfasste Zahlung bekommt. Nur eine Mietzahlung
 * (und nur ein positiver Betrag) per Überweisung bleibt offen; Kaution,
 * Schaden, Anpassung und Rückzahlungen werden wie bisher sofort verbucht.
 */
export function recordedPaymentStatus(
  type: string,
  method: string,
  amount: string | number,
): "completed" | "pending" {
  return type === "rental" && method === "transfer" && Number(amount) > 0 ? "pending" : "completed";
}

/** Ob eine Zahlungszeile eine offene Überweisung der Miete ist. */
export function isOpenTransferRental(payment: {
  type: string;
  method: string;
  status: string;
}): boolean {
  return payment.type === "rental" && payment.method === "transfer" && payment.status === "pending";
}

/** Summe der offenen Überweisungen einer Buchung (Miete), in Rappen. */
export function openTransferCents(
  rows: ReadonlyArray<{ type: string; method: string; status: string; amount: string }>,
): number {
  return rows
    .filter(isOpenTransferRental)
    .reduce((sum, row) => sum + Math.round(Number.parseFloat(row.amount) * 100), 0);
}

/**
 * Ganze Kalendertage zwischen zwei ISO-Daten (JJJJ-MM-TT), nie negativ.
 * Unbrauchbare Angaben gelten als 0 -- lieber kein Hinweis als ein falscher.
 */
export function daysSinceIssue(issueDate: string, today: string): number {
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  if (!iso.test(issueDate) || !iso.test(today)) return 0;
  const tage = Math.round(
    (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${issueDate}T00:00:00Z`)) / 86_400_000,
  );
  return Number.isFinite(tage) && tage > 0 ? tage : 0;
}

/** Ob für eine offene Überweisung eine Erinnerung fällig ist. */
export function transferReminderDue(days: number): boolean {
  return days >= TRANSFER_REMINDER_DAYS;
}
