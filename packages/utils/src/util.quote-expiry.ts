/**
 * Die Frist eines Angebots — der EINE Rechenpunkt.
 *
 * Ein Angebot ist eine Reservierung mit `status = "quote"`. Seit 17.12.2026 ist
 * es nur noch eine begrenzte Zeit lang vom Kunden annehmbar. Der Zustand
 * "abgelaufen" ist **abgeleitet**, nicht im Status-Enum: ein eigener Enum-Wert
 * waere eine Luege, bis ein Hintergrundlauf die Zeilen umschreibt, und einen
 * solchen Lauf gibt es hier nicht. Abgeleitet stimmt er in der Sekunde, in der
 * er stimmt.
 *
 * `quoteExpiresAt === null` heisst **laeuft nie ab**. Das ist die sichere
 * Richtung: Angebote, die vor der Wanderung 0107 entstanden sind, tragen keine
 * Frist und bleiben annehmbar, statt rueckwirkend alle auf einmal zu sterben.
 *
 * Die Frist begrenzt **die Selbstbedienung des Kunden**, nicht den Vermieter.
 * Eine Handbestaetigung im Dashboard (`updateReservationStatus`) geht weiterhin,
 * auch nach Ablauf — so hat Stefan es bestellt.
 */

/** Wie lange ein frisch ausgesendetes Angebot annehmbar ist. */
export const QUOTE_VALIDITY_HOURS = 24;

const MS_PER_HOUR = 60 * 60 * 1000;

/** Die Frist zu einem Aussendezeitpunkt. Auch beim erneuten Senden benutzt. */
export const quoteExpiresAtFrom = (sentAt: Date): Date =>
  new Date(sentAt.getTime() + QUOTE_VALIDITY_HOURS * MS_PER_HOUR);

export interface QuoteExpiryInput {
  status: string;
  quoteExpiresAt: Date | null | undefined;
}

/**
 * Abgelaufen ist nur, was ein Angebot IST und dessen Frist verstrichen ist.
 * Eine angenommene oder abgelehnte Buchung ist nie "abgelaufen", egal was in
 * `quoteExpiresAt` noch steht.
 */
export const isQuoteExpired = (
  { status, quoteExpiresAt }: QuoteExpiryInput,
  now: Date = new Date(),
): boolean =>
  status === "quote" && quoteExpiresAt != null && quoteExpiresAt.getTime() <= now.getTime();

/** Genau dann annehmbar, wenn es ein offenes Angebot innerhalb der Frist ist. */
export const isQuoteAcceptable = (input: QuoteExpiryInput, now: Date = new Date()): boolean =>
  input.status === "quote" && !isQuoteExpired(input, now);
