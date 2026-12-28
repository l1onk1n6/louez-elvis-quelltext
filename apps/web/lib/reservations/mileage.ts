import { calculateDuration } from "@louez/utils";

/**
 * Kilometersaetze nach Elvis' Vorgabe vom 11.12.2026 (ueber Stefan, woertlich):
 *   Bus neun Sitzer            0.50 pro km
 *   Personenwagen              0.30 pro km
 *   Transporter und Lieferwagen 0.50 pro km
 *   Anhaenger ist unbegrenzt
 *
 * Vorher lag der Transportersatz bei 0.70, der Bus fiel durch das Raster und
 * wurde mit 0.30 gerechnet, und KEINE der vier Anhaenger-Kategorien der Anlage
 * wurde erkannt ("Anhaenger 2700", "AutoTransport-Anhaenger", "Kipperanhaenger",
 * "Kleiner Anhaenger") -- sie bekamen 100 Freikilometer und 0.30 darueber,
 * obwohl Anhaenger unbegrenzt fahren. Darum erkennt die Zuordnung Anhaenger,
 * Busse und Transporter jetzt am Wortbestandteil statt an einer Liste exakter
 * Namen: eine neue Kategorie "Anhaenger 1500" faellt sonst wieder durch.
 */
export type MileageCategoryKind = "car" | "bus" | "transporter" | "trailer" | "none" | "other";

/** Satz je Art in Franken pro Kilometer. 0 heisst: keine Mehrkilometer. */
export const MILEAGE_RATES: Record<MileageCategoryKind, number> = {
  car: 0.3,
  bus: 0.5,
  transporter: 0.5,
  trailer: 0,
  none: 0,
  other: 0.3,
};

const normalizeCategory = (name: string | null | undefined) =>
  (name ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();

/** Kategorien, die gar kein Fahrzeug sind und darum keine Kilometer tragen. */
const OHNE_KILOMETER = ["rippa", "rippa zubehor", "transport"];

export const getMileageCategoryKind = (name: string | null | undefined): MileageCategoryKind => {
  const normalized = normalizeCategory(name);
  if (normalized === "") return "other";
  // Reihenfolge ist entscheidend: "AutoTransport-Anhaenger" enthaelt BEIDE
  // Woerter, und ein Anhaenger fahrt unbegrenzt. Zubehoer und Dienstleistungen
  // ("Transport" = Chauffeur-Service) sind exakt gemeint, nicht als Wortteil,
  // sonst faenge "Transporter Mittel" darin.
  if (OHNE_KILOMETER.includes(normalized)) return "none";
  if (normalized.includes("anhanger")) return "trailer";
  if (normalized.includes("bus")) return "bus";
  if (normalized.includes("transporter") || normalized.includes("lieferwagen")) return "transporter";
  if (["kleinwagen", "suv", "limousine", "kombi", "pkw", "personenwagen"].includes(normalized)) return "car";
  return "other";
};

/**
 * Der Satz einer Buchung: der hoechste Satz aller enthaltenen Kategorien.
 * Ein Anhaenger neben einem Transporter macht die Fahrt nicht guenstiger.
 */
/**
 * Arten mit Tacho, deren Protokoll ohne Kilometerstand nicht abgeschlossen
 * werden darf (Stefan 23.12.2026: «mach das zum Pflichtfeld»). Bis elvis.3
 * galt nur "car" und "transporter" -- der Bus (VW T6 9-Sitze, Kategorie
 * "Bus 9 Sitzer", Satz 0.50) fiel heraus, und Buchung 2026-0041 bekam
 * weder Abhol- noch Rueckgabestand und damit keine Mehrkilometer.
 * Ausgenommen: Anhaenger (kein Tacho), Zubehoer/Dienstleistung ("none") und
 * "other" (unbekannte oder geloeschte Kategorie, darunter die archivierten
 * Bagger ohne gueltige Kategorie) -- dort waere ein Pflichtfeld geraten.
 */
export const ODOMETER_CATEGORY_KINDS: ReadonlyArray<MileageCategoryKind> = ["car", "bus", "transporter"];

export const requiresOdometerForCategory = (name: string | null | undefined): boolean =>
  ODOMETER_CATEGORY_KINDS.includes(getMileageCategoryKind(name));

export const getMileageRateForCategories = (categoryNames: Array<string | null | undefined>): number => {
  const saetze = categoryNames.map((name) => MILEAGE_RATES[getMileageCategoryKind(name)]);
  return saetze.length === 0 ? 0 : Math.max(0, ...saetze);
};

export const DAILY_FREE_KILOMETRES = 100;

export const getRentalMileage = (categoryNames: Array<string | null | undefined>) => {
  const rate = getMileageRateForCategories(categoryNames);
  return {
    dailyMileageAllowanceKm: rate > 0 ? DAILY_FREE_KILOMETRES : 0,
    mileageRatePerKm: rate.toFixed(2),
  };
};

export function getIncludedRentalKilometres(
  segments: ReadonlyArray<{ startDate: Date; endDate: Date; dailyMileageAllowanceKm: number; mileageRatePerKm: string }>,
  timezone?: string,
): number | null {
  // Null Freikilometer heisst in dieser Anlage **unbegrenzt**, nicht "jeder
  // Kilometer kostet". So war es seit jeher gemeint -- die alten Buchungen
  // tragen dazu einen Preis groesser null -- und so liest es die Rueckgabe:
  // liefert diese Funktion null, entsteht kein Mehrkilometer.
  //
  // Bis zum 12.12.2026 verlangte die Bedingung zusaetzlich einen Preis
  // groesser null. Anhaenger tragen aber Preis 0 und fielen damit heraus: sie
  // bekamen 0 Freikilometer statt unbegrenzter. Dass trotzdem nichts
  // verrechnet wurde, lag allein an der Multiplikation mit 0 -- ein Zufall,
  // kein Entwurf, und auf Vertrag und Rechnung stand deshalb gar nichts.
  if (segments.some((segment) => segment.dailyMileageAllowanceKm === 0)) {
    return null;
  }
  return segments.reduce((total, segment) => total + segment.dailyMileageAllowanceKm *
    calculateDuration(segment.startDate, segment.endDate, "day", timezone), 0);
}

/** Die Schreibweise fuer "unbegrenzt": null Freikilometer. */
export const UNLIMITED_ALLOWANCE_KM = 0;

/**
 * Die Kilometerwerte einer Buchung, mit der Moeglichkeit, unbegrenzte
 * Kilometer zu erzwingen.
 *
 * `unlimited` setzt die Freikilometer auf null und laesst den aus der
 * Fahrzeugkategorie abgeleiteten Preis stehen. Der Preis bleibt damit
 * sichtbar, wird aber nie angewandt -- so ist nachvollziehbar, welcher Satz
 * ohne die Zusage gegolten haette.
 */
/** Eine Miete unter 24 Stunden. Kuerzer als ein Miettag, in Stunden gedacht. */
export const STUNDENMIETE_GRENZE_MS = 24 * 60 * 60 * 1000;

/**
 * Faehrt diese Buchung nach Elvis' Regel vom 12.12.2026 automatisch
 * unbegrenzt?
 *
 * Seine Worte: «Lieferwagen bleibt bei Stundenmiete km unbegrenzt», waehrend
 * fuer Personenwagen 100 km je Tag und 0.30 pro Mehrkilometer bleiben.
 *
 * "Stundenmiete" ist dabei die **Dauer**, nicht der Tarif: am 12.12. waren
 * alle 55 Fahrzeuge tageweise bepreist, kein einziges stundenweise. Eine
 * Regel am Tarif haette also nie gegriffen -- Elvis vermietet den Lieferwagen
 * fuer zwei Stunden zu einem abgemachten Preis (Buchung 2026-0008).
 */
export const giltStundenmieteUnbegrenzt = (
  categoryNames: Array<string | null | undefined>,
  startDate: Date | null | undefined,
  endDate: Date | null | undefined,
): boolean => {
  if (!startDate || !endDate) return false;
  const dauer = endDate.getTime() - startDate.getTime();
  if (!Number.isFinite(dauer) || dauer <= 0 || dauer >= STUNDENMIETE_GRENZE_MS) return false;
  // Nur Transporter und Lieferwagen. Ein Personenwagen fuer drei Stunden
  // behaelt seine 100 Freikilometer -- so hat Elvis es entschieden.
  return categoryNames.some((name) => getMileageCategoryKind(name) === "transporter");
};

export const getRentalMileageWithOverride = (
  categoryNames: Array<string | null | undefined>,
  options?: { unlimited?: boolean; startDate?: Date | null; endDate?: Date | null },
) => {
  const abgeleitet = getRentalMileage(categoryNames);
  const automatisch = giltStundenmieteUnbegrenzt(
    categoryNames,
    options?.startDate ?? null,
    options?.endDate ?? null,
  );
  if (!options?.unlimited && !automatisch) return abgeleitet;
  return { ...abgeleitet, dailyMileageAllowanceKm: UNLIMITED_ALLOWANCE_KM };
};

/** Traegt diese Buchung unbegrenzte Kilometer? */
export const hasUnlimitedMileage = (reservation: {
  dailyMileageAllowanceKm: number;
}): boolean => reservation.dailyMileageAllowanceKm === UNLIMITED_ALLOWANCE_KM;

/** Obergrenze fuer von Hand angegebene Freikilometer je Miettag. */
export const MAX_DAILY_ALLOWANCE_KM = 10_000;

/**
 * Eine gueltige Angabe "Inklusive Kilometer pro Miettag" aus der Selbstmiete:
 * ganze Zahl von 0 bis MAX_DAILY_ALLOWANCE_KM, wobei 0 "unbegrenzt" heisst --
 * dieselbe Schreibweise wie auf der Reservierung.
 */
export const isValidDailyAllowanceKm = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_DAILY_ALLOWANCE_KM;

/**
 * Die Freikilometer einer Buchung aus der Selbstmiete: die beim Erstellen des
 * Kundenlinks abgemachten, sonst die aus der Fahrzeugkategorie abgeleiteten.
 * Der Kilometerpreis bleibt immer der abgeleitete -- er wird bei "unbegrenzt"
 * nie angewandt, bleibt aber nachlesbar (wie bei getRentalMileageWithOverride).
 */
export const applyAgreedDailyAllowance = <T extends { dailyMileageAllowanceKm: number }>(
  derived: T,
  agreedDailyAllowanceKm: number | null | undefined,
): T => (agreedDailyAllowanceKm == null ? derived : { ...derived, dailyMileageAllowanceKm: agreedDailyAllowanceKm });
