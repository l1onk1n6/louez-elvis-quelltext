/**
 * Regeln fuer den Kilometerstand einer Rueckgabe, gemessen am eigenen
 * Abholstand derselben Vermietung.
 *
 * Reine Regeln ohne Datenbank- und Netzzugriff: Browser und Server fragen
 * dieselbe Funktion, damit die Meldung am Schalter und die Abweisung beim
 * Speichern nicht auseinanderlaufen. Diese Datei hat absichtlich keine
 * Importe, damit sie auch im Browser geladen werden kann -- odometer.ts ist
 * "server-only" und faellt dafuer aus.
 */

export type ReturnOdometerCheck =
  | { valid: true }
  | { valid: false; reason: "below_departure"; departureOdometerKm: number };

/**
 * Ein Fahrzeug kann nicht rueckwaerts fahren: der Rueckgabestand ist niemals
 * kleiner als der Abholstand.
 *
 * - Gleicher Stand ist erlaubt (das Fahrzeug stand, zum Beispiel bei einer
 *   Absage nach der Uebergabe).
 * - Groesserer Stand ist erlaubt, das ist der Normalfall.
 * - Kleinerer Stand wird abgewiesen.
 * - Ohne Abholstand gibt es nichts zu vergleichen, dann erlaubt: eine
 *   Rueckgabe soll nicht an einer fehlenden Abholpruefung scheitern.
 */
export function checkReturnOdometer(params: {
  returnOdometerKm: number;
  departureOdometerKm: number | null | undefined;
}): ReturnOdometerCheck {
  const departure = params.departureOdometerKm;
  if (departure == null || !Number.isFinite(departure)) return { valid: true };
  if (!Number.isFinite(params.returnOdometerKm)) return { valid: true };
  if (params.returnOdometerKm < departure) {
    return { valid: false, reason: "below_departure", departureOdometerKm: departure };
  }
  return { valid: true };
}

/** Deutsche Meldung fuer den Schalter, mit dem Abholstand im Text. */
export function formatReturnOdometerHint(departureOdometerKm: number): string {
  return (
    "Der Rückgabestand darf nicht unter dem Abholstand von " +
    departureOdometerKm.toLocaleString("de-CH") +
    " km liegen."
  );
}
