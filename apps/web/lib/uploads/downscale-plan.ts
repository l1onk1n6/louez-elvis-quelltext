/**
 * Entscheidet, ob und wie ein Bild vor dem Hochladen verkleinert wird.
 *
 * Anlass, am 11.12.2026 an der Elvis-Anlage gemessen: Die Fotos der
 * Uebergabeprotokolle kommen als PNG mit 4.8 bis 5.6 MB vom Telefon -- sechs
 * Bilder je Uebergabe, also rund 30 MB, 60 MB je Vermietung. Bilder, die der
 * Browser selbst neu kodiert hat, liegen beim gleichen Motiv bei 173 KB. Der
 * Hochladeweg schickte die Datei bis dahin unveraendert weiter
 * (`files.upload(file, { contentType: file.type })`): kein Verkleinern, keine
 * Umwandlung, keine Begrenzung der Kantenlaenge. Fuer ein Beweisfoto von Lack
 * und Tachostand zaehlt Lesbarkeit, nicht Druckauflösung.
 *
 * Reine Funktionen ohne Browser- und Netzzugriff, damit sie vollstaendig
 * durchgerechnet werden koennen. Das eigentliche Zeichnen passiert im Browser.
 */

/** Lange Kante des Hauptbildes. Reicht fuer Kennzeichen und Tachostand. */
export const MAX_EDGE_PX = 1600;

/** Lange Kante des Vorschaubildes fuer Kacheln und Listen. */
export const THUMBNAIL_EDGE_PX = 400;

/** webp-Qualitaet. 0.8 ist der uebliche Punkt, an dem nichts auffaellt. */
export const WEBP_QUALITY = 0.8;

/**
 * Zielformate in der Reihenfolge, in der sie versucht werden.
 *
 * Am 12.12.2026 an einem echten Uebergabefoto gemessen: der Browser lieferte
 * fuer `canvas.toBlob(..., "image/webp")` ein **PNG** zurueck -- das Bild war
 * korrekt auf 1600 x 2133 verkleinert (im Dateikopf nachgelesen), wog als PNG
 * aber 5,8 MB. Ohne Zwischenstufe faellt so ein Browser von webp direkt auf
 * PNG, und die ganze Verkleinerung verpufft.
 *
 * JPEG schliesst diese Luecke: dasselbe Bild wiegt damit 200 bis 400 KB, und
 * kodieren kann es jeder Browser. PNG bleibt der letzte Notnagel.
 */
export const ZIELFORMATE = ["image/webp", "image/jpeg"] as const;
export type Zielformat = (typeof ZIELFORMATE)[number];

/** Darunter lohnt die Umwandlung nicht: 300 KB sind schon klein genug. */
export const CONVERT_ABOVE_BYTES = 300 * 1024;

export type DownscalePlan =
  | { convert: false; reason: "not-an-image" | "small-enough" | "unsupported-format" }
  | {
      convert: true;
      /** Zielgroesse des Hauptbildes. */
      width: number;
      height: number;
      /** Zielgroesse des Vorschaubildes. */
      thumbnailWidth: number;
      thumbnailHeight: number;
      mimeType: "image/webp";
      quality: number;
    };

/** Formate, die ein Browser zuverlaessig in ein Canvas zeichnen kann. */
const ZEICHENBARE_FORMATE = ["image/jpeg", "image/png", "image/webp", "image/gif"];

/**
 * Seitenverhaeltnis erhalten und die lange Kante auf `maxEdge` begrenzen.
 * Kleinere Bilder werden nicht vergroessert.
 */
export function fitWithinEdge(
  width: number,
  height: number,
  maxEdge: number,
): { width: number; height: number } {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { width: 0, height: 0 };
  }
  const longEdge = Math.max(width, height);
  if (longEdge <= maxEdge) {
    return { width: Math.round(width), height: Math.round(height) };
  }
  const faktor = maxEdge / longEdge;
  // Mindestens ein Pixel, sonst entsteht ein leeres Canvas.
  return {
    width: Math.max(1, Math.round(width * faktor)),
    height: Math.max(1, Math.round(height * faktor)),
  };
}

/**
 * Der Plan fuer eine Datei. `convert: false` heisst: unveraendert hochladen,
 * und `reason` sagt warum -- so ist im Nachhinein nachvollziehbar, warum ein
 * Bild gross geblieben ist.
 */
export function planDownscale(params: {
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
}): DownscalePlan {
  if (!params.mimeType.startsWith("image/")) {
    return { convert: false, reason: "not-an-image" };
  }
  if (!ZEICHENBARE_FORMATE.includes(params.mimeType)) {
    // HEIC und Konsorten: der Browser kann sie nicht sicher zeichnen, lieber
    // unveraendert durchlassen als ein leeres Bild erzeugen.
    return { convert: false, reason: "unsupported-format" };
  }

  const zuGross = Math.max(params.width, params.height) > MAX_EDGE_PX;
  const zuSchwer = params.sizeBytes > CONVERT_ABOVE_BYTES;
  if (!zuGross && !zuSchwer) {
    return { convert: false, reason: "small-enough" };
  }

  const haupt = fitWithinEdge(params.width, params.height, MAX_EDGE_PX);
  const vorschau = fitWithinEdge(params.width, params.height, THUMBNAIL_EDGE_PX);
  return {
    convert: true,
    width: haupt.width,
    height: haupt.height,
    thumbnailWidth: vorschau.width,
    thumbnailHeight: vorschau.height,
    mimeType: "image/webp",
    quality: WEBP_QUALITY,
  };
}

/** Dateiname mit webp-Endung, damit Schluessel und Inhalt zusammenpassen. */
export function toWebpFileName(name: string): string {
  return toFileNameForType(name, "image/webp");
}

/**
 * Dateiname mit der Endung, die zum tatsaechlichen Inhalt passt.
 *
 * Schluessel und Inhalt muessen zusammenpassen, sonst heisst eine JPEG-Datei
 * `.webp` und jeder spaetere Blick auf die Endung taeuscht. Ein unbekannter
 * Typ bekommt `.png`, wie es der Hochladeweg schon immer getan hat.
 */
export function toFileNameForType(name: string, mimeType: string): string {
  const ohneEndung = name.replace(/\.[A-Za-z0-9]{1,5}$/, "");
  const sauber = ohneEndung.trim() || "bild";
  const endung =
    mimeType === "image/webp" ? "webp" : mimeType === "image/jpeg" ? "jpg" : "png";
  return `${sauber}.${endung}`;
}
