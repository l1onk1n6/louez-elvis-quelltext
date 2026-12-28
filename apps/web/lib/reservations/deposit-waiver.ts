/**
 * Wann die Kaution einer Buchung bei der Abholung abgewaehlt werden darf.
 *
 * Reine Regel ohne Datenbank- und Netzzugriff, damit sie vollstaendig
 * durchgerechnet werden kann. Browser und Server fragen dieselbe Funktion,
 * damit der angezeigte Schalter und der Schreibvorgang nicht auseinanderlaufen.
 *
 * Die AGB verlangen dafuer keine Aenderung: Abschnitt 5 erlaubt eine abweichende
 * Hoehe, wenn sie im Mietvertrag vereinbart ist, und der Vertrag weist die Hoehe
 * ohnehin aus (lib/pdf/generate.ts).
 */

/** Kautionsstaende, ab denen Geld im Spiel ist und nicht mehr abgewaehlt wird. */
export const HANDLED_DEPOSIT_STATUSES = ["card_saved", "authorized", "captured"] as const;

export type DepositWaiverRefusal =
  /** Kundenbuchung: die Kaution war Teil des Angebots, das der Kunde gesehen hat. */
  | "not_manual_booking"
  /** Vorautorisiert, Karte hinterlegt oder eingezogen -- Geld liegt schon. */
  | "deposit_already_handled"
  /** Es gibt keine Kaution, die abgewaehlt werden koennte. */
  | "no_deposit_to_waive";

export type DepositWaiverCheck =
  | { allowed: true }
  | { allowed: false; reason: DepositWaiverRefusal };

/**
 * Nur bei eigener Buchung (source "manual") und nur, solange die Kaution weder
 * vorautorisiert noch eingezogen ist. Wuerde deposit_amount auf 0 gesetzt,
 * waehrend Geld liegt, entstuende eine Buchung, die auf eine Rueckgabe wartet,
 * die niemand ausloesen kann.
 */
export function checkDepositWaiver(params: {
  source: string | null;
  depositAmount: number;
  depositStatus: string | null;
  hasCompletedDepositPayment: boolean;
}): DepositWaiverCheck {
  if (params.source !== "manual") {
    return { allowed: false, reason: "not_manual_booking" };
  }
  if (!Number.isFinite(params.depositAmount) || params.depositAmount <= 0) {
    return { allowed: false, reason: "no_deposit_to_waive" };
  }
  if (
    params.hasCompletedDepositPayment ||
    (HANDLED_DEPOSIT_STATUSES as readonly string[]).includes(params.depositStatus ?? "")
  ) {
    return { allowed: false, reason: "deposit_already_handled" };
  }
  return { allowed: true };
}

/**
 * Ob der Schalter in der Abholansicht ueberhaupt erscheint. Gleiche Regel,
 * eigener Name, damit die Seite nicht den Grund auswerten muss.
 */
export function isDepositWaivable(params: {
  source: string | null;
  depositAmount: number;
  depositStatus: string | null;
  hasCompletedDepositPayment: boolean;
}): boolean {
  return checkDepositWaiver(params).allowed;
}

/** Der Kautionsstand, der eine abgewaehlte Kaution kennzeichnet. */
export const WAIVED_DEPOSIT_STATUS = "none";
