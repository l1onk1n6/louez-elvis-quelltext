const VISUAL_EVIDENCE_EXTENSION = /\.(?:jpe?g|png|gif|webp|mp4|mov|webm)$/i;

export const isVisualDamageEvidence = (key: string): boolean =>
  VISUAL_EVIDENCE_EXTENSION.test(key);


export const REQUIRED_INSPECTION_PHOTO_LABELS = [
  "Fahrzeug von vorne",
  "Beifahrerseite",
  "Heck",
  "Fahrerseite",
  "Tachostand",
] as const;

export type DeparturePhotoLabel = (typeof REQUIRED_INSPECTION_PHOTO_LABELS)[number];

export function getMissingVehiclePhotoLabels(
  photos: ReadonlyArray<{ caption?: string | null }>,
): DeparturePhotoLabel[] {
  const selectedLabels = new Set(photos.map((photo) => photo.caption));
  return REQUIRED_INSPECTION_PHOTO_LABELS.filter((label) => !selectedLabels.has(label));
}

export const OPERATING_HOURS_PHOTO_LABEL = "Betriebsstundenanzeige";
export const EXCAVATOR_PHOTO_LABELS = [OPERATING_HOURS_PHOTO_LABEL] as const;
export const ADDITIONAL_INSPECTION_PHOTO_LABEL = "Zusätzliches Foto";

export function usesOperatingHours(categoryName?: string | null): boolean {
  return categoryName?.trim().toUpperCase() === "RIPPA";
}

export function isRippaAccessory(categoryName?: string | null): boolean {
  return categoryName?.trim().toUpperCase() === "RIPPA ZUBEHÖR";
}

export function isOperatingHours(value: unknown): value is number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 99_999_999.99) {
    return false;
  }
  return Number(value.toFixed(2)) === value;
}

export function hasOperatingHoursPhoto(
  photos: ReadonlyArray<{ key: string; caption?: string | null }>,
): boolean {
  return photos.some(
    ({ key, caption }) => caption === OPERATING_HOURS_PHOTO_LABEL && /\.(?:jpe?g|png|gif|webp)$/i.test(key),
  );
}

/**
 * Fuehrerausweis-Nachweis bei der Abholung.
 *
 * Abschnitt 2 der AGB verlangt die Kontrolle der Fahrberechtigung vor der
 * Uebergabe. Der Online-Upload ist nur ein Zeitgewinn; verbindlich wird die
 * Kontrolle am Schalter. Bewusst nach demselben Muster wie
 * hasOperatingHoursPhoto gebaut -- gleiche Beschriftung, gleiche
 * Bilderkennung -- damit es fuer Pflichtfotos nur einen Mechanismus gibt.
 */
export const DRIVER_LICENSE_PHOTO_LABEL = "Führerausweis";

export function hasDriverLicensePhoto(
  photos: ReadonlyArray<{ key: string; caption?: string | null }>,
): boolean {
  return photos.some(
    ({ key, caption }) => caption === DRIVER_LICENSE_PHOTO_LABEL && /\.(?:jpe?g|png|gif|webp)$/i.test(key),
  );
}

/** Welcher Nachweis die Fahrberechtigung bei der Abholung getragen hat. */
export type DepartureLicenseEvidence = "photo" | "online_confirmed";

/**
 * Entscheidet, ob die Abholung den Fuehrerausweis-Nachweis hat, und welchen.
 *
 * Reine Regel, absichtlich ohne Datenbank- und Netzzugriff, damit sie
 * vollstaendig durchgerechnet werden kann. null heisst: Abholung verweigern.
 *
 * - Ein Foto im Protokoll traegt immer.
 * - Eine Bestaetigung traegt nur zusammen mit einem tatsaechlich vorhandenen
 *   Online-Upload. Ohne Upload-Zeile ist das Haekchen wertlos, sonst liesse
 *   sich die Pflicht mit einem Klick abwaehlen.
 * - Ein vorhandener Upload allein traegt nicht: Stefans Vorgabe ist die
 *   Kontrolle am Schalter, nicht das Vorhandensein einer Datei.
 */
export function resolveDepartureLicenseEvidence(params: {
  hasPhoto: boolean;
  confirmedOnline: boolean;
  onlineUploadExists: boolean;
}): DepartureLicenseEvidence | null {
  if (params.hasPhoto) return "photo";
  if (params.confirmedOnline && params.onlineUploadExists) return "online_confirmed";
  return null;
}

/**
 * Beschriftungen, die der Abholassistent am ersten Fahrzeug anbietet: die fuenf
 * Pflichtansichten plus den Fuehrerausweis. Der Ausweis gehoert zur Person, nicht
 * zum Fahrzeug, darum wird er genau einmal je Protokoll verlangt und steht nicht
 * in REQUIRED_INSPECTION_PHOTO_LABELS (die gelten je Fahrzeug).
 */
export const DEPARTURE_PHOTO_LABELS = [
  ...REQUIRED_INSPECTION_PHOTO_LABELS,
  DRIVER_LICENSE_PHOTO_LABEL,
] as const;

export function withOperatingHoursNote(notes: string | null, hours: string | null): string | null {
  if (hours === null) return notes;
  return ["Betriebsstundenstand: " + Number(hours).toLocaleString("de-CH") + " h", notes]
    .filter(Boolean)
    .join("\n");
}
