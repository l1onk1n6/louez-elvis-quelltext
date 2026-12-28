// Startseite: offene Mietanfragen (Schnellmiete/Kundenaufnahme) und Kollisionen
// einer Mietverlaengerung -- Verhalten wie elvis.13 (dashboard/page.tsx), hier
// als reine Funktionen, damit Beschriftung und Auswahl ohne Datenbank pruefbar
// sind. Die Abfragen liegen in `rental-intakes.ts`.

export type RentalIntakeSource = {
  id: string;
  category: string | null;
  productName: string | null;
  firstName: string | null;
  lastName: string | null;
  startDate: Date;
  endDate: Date;
  intakeSubmittedAt: Date | null;
  submittedContact: { firstName?: string | null; lastName?: string | null } | null;
};

export type RentalIntakeRow = {
  id: string;
  label: string;
  customerName: string;
  startDate: Date;
  endDate: Date;
  intakeSubmittedAt: Date | null;
};

/** Hoechstens so viele Anfragen auf der Startseite; der Rest unter «Alle Mietanfragen». */
export const HOME_RENTAL_INTAKES_MAX = 5;

/**
 * Fahrzeug vor Kategorie; der Name, den der Kunde selbst eingereicht hat, vor
 * dem des Kundenstamms (Feld fuer Feld, wie elvis.13).
 */
export const toRentalIntakeRow = ({
  submittedContact,
  category,
  productName,
  firstName,
  lastName,
  ...row
}: RentalIntakeSource): RentalIntakeRow => ({
  ...row,
  label: productName ?? category ?? "Fahrzeug nach Absprache",
  customerName:
    [submittedContact?.firstName ?? firstName, submittedContact?.lastName ?? lastName]
      .filter(Boolean)
      .join(" ") || "Kundendaten noch offen",
});

const zurich = new Intl.DateTimeFormat("de-CH", { dateStyle: "medium", timeZone: "Europe/Zurich" });

/** «22.12.2026 – 24.12.2026» in der Zeitzone des Betriebs, wie elvis.13. */
export const formatRentalIntakePeriod = (start: Date, end: Date) =>
  // Elvis (elvis.9): ein offener Zeitraum (Laenge null) heisst «nach Absprache».
  new Date(start).getTime() === new Date(end).getTime()
    ? "Zeitraum nach Absprache"
    : `${zurich.format(start)} – ${zurich.format(end)}`;

export type ExtensionSegment = {
  id: string;
  reservationId: string | null;
  productId: string | null;
  collisionReservationIds: string[] | null;
  startDate: Date | null;
  endDate: Date | null;
};

/** Nur ein Verlaengerungsabschnitt mit Fahrzeug, Zeitraum und gemerkten Kollisionen wird nachgeprueft. */
export const needsCollisionCheck = (
  segment: ExtensionSegment,
): segment is ExtensionSegment & { productId: string; startDate: Date; endDate: Date; collisionReservationIds: string[] } =>
  Boolean(segment.productId && segment.startDate && segment.endDate && (segment.collisionReservationIds ?? []).length > 0);
