/**
 * Elvis (elvis.9, Stefan 23.12.2026): «Kundendaten anfordern» darf ohne Zeitraum einen Link
 * erstellen. `quick_rental_requests.start_date/end_date` sind NOT NULL; ein offener Zeitraum
 * wird darum ohne Wanderung als Zeitraum der Laenge null gespeichert (Beginn = Ende =
 * Erstellung). Er ueberschneidet nie eine Buchung, und ueberall, wo ein Zeitraum gezeigt wird,
 * heisst er «nach Absprache». Vor «Fahrzeug zuordnen» und «Als Reservierung uebernehmen» legt
 * das Team ihn fest (`setFastTrackPeriod`).
 */
export const isOpenFastTrackPeriod = (start: Date | string, end: Date | string): boolean =>
  new Date(start).getTime() === new Date(end).getTime();

export const OPEN_PERIOD_LABEL = "nach Absprache";

/** Fahrzeug offen: der Kunde waehlt keine Kategorie, das Team ordnet ein Fahrzeug zu. */
export const OPEN_VEHICLE_LABEL = "Fahrzeug nach Absprache";
