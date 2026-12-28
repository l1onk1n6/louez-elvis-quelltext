/** Customer actions: respond to a quote, pay, sign or download the contract. */

import { isQuoteExpired } from "@louez/utils";

export interface ReservationActionsInput {
  status: string;
  /**
   * Elvis (angebote): Frist des Angebots. `null`/fehlend heisst "ohne Frist"
   * (Altbestand vor Wanderung 0107). Ohne sie zeigte die Oberflaeche einen
   * Annahmeknopf, den die Serveraktion danach mit `quoteExpired` ablehnt.
   */
  quoteExpiresAt?: Date | null;
  /** Nur fuer Tests: der Zeitpunkt, gegen den die Frist gehalten wird. */
  now?: Date;
  /** What remains to pay for the rental (`getRentalBalance`): payable while above zero. */
  rentalDue: number;
  isSigned: boolean;
  stripeAccountId: string | null | undefined;
  stripeChargesEnabled: boolean | null | undefined;
}

export type ReservationRequiredAction = "quote" | "payment";

export interface ReservationActions {
  /** The one thing to do next, in priority order: quote, then payment. */
  required: ReservationRequiredAction | null;
  canCancelRequest: boolean;
  canAcceptQuote: boolean;
  /** Angebot, dessen Frist verstrichen ist: sichtbar, aber nicht mehr annehmbar. */
  quoteExpired: boolean;
  canPay: boolean;
  canSign: boolean;
  canDownloadContract: boolean;
}

const CONTRACT_STATUSES: ReadonlySet<string> = new Set(["confirmed", "ongoing", "completed"]);
// A balance is paid while the rental is confirmed, runs, or after it ended.
const PAYABLE_STATUSES: ReadonlySet<string> = new Set(["confirmed", "ongoing", "completed"]);
// A finished rental is no longer signed: its contract stays as it was.
const SIGNABLE_STATUSES: ReadonlySet<string> = new Set(["confirmed", "ongoing"]);

/** The customer can sign a contract the store confirmed, until the rental ends. */
export const canSignContract = (status: string, isSigned: boolean): boolean =>
  SIGNABLE_STATUSES.has(status) && !isSigned;

export const getReservationActions = ({
  status,
  quoteExpiresAt = null,
  now,
  rentalDue,
  isSigned,
  stripeAccountId,
  stripeChargesEnabled,
}: ReservationActionsInput): ReservationActions => {
  // Abgelaufene Angebote bleiben sichtbar, aber ohne Annahmeknopf. Gerechnet
  // wird an der einen Stelle in @louez/utils.
  const quoteExpired = isQuoteExpired({ status, quoteExpiresAt }, now ?? new Date());
  const canAcceptQuote = status === "quote" && !quoteExpired;
  const stripeActive = Boolean(stripeAccountId) && stripeChargesEnabled === true;
  const canPay = PAYABLE_STATUSES.has(status) && rentalDue > 0 && stripeActive;
  const canDownloadContract = CONTRACT_STATUSES.has(status);
  const canSign = canSignContract(status, isSigned);

  const required: ReservationRequiredAction | null = canAcceptQuote
    ? "quote"
    : canPay
      ? "payment"
      : null;

  return {
    required,
    canCancelRequest: status === "pending",
    canAcceptQuote,
    quoteExpired,
    canPay,
    canSign,
    canDownloadContract,
  };
};
