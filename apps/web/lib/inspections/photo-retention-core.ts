/**
 * Aufbewahrung der Fotos aus Fahrzeugprotokollen (Abgabe und Rueckgabe).
 *
 * Fotos aelter als 730 Tage (zwei Jahre) werden geloescht: zuerst das Objekt
 * im Speicher -- Foto UND Vorschaubild --, danach die Zeile in
 * `inspection_photos`. Scheitert das Objekt, bleibt die Zeile stehen und der
 * naechste Lauf versucht es wieder; so bleibt kein Objekt ohne Zeile zurueck,
 * das niemand mehr findet.
 *
 * Ohne DB- und Speicherzugriff, damit der Test die Regel mit fester Uhrzeit
 * pruefen kann. Die Verdrahtung steht in photo-retention.ts.
 */

export const INSPECTION_PHOTO_RETENTION_DAYS = 730;

/** Hoechstens so viele Fotos je Lauf; der Rest folgt am naechsten Tag. */
export const INSPECTION_PHOTO_PURGE_BATCH = 500;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Grenze: ein Foto mit `createdAt` VOR diesem Zeitpunkt ist faellig. */
export function inspectionPhotoCutoff(now: Date): Date {
  return new Date(now.getTime() - INSPECTION_PHOTO_RETENTION_DAYS * DAY_MS);
}

export function isInspectionPhotoExpired(createdAt: Date, now: Date): boolean {
  return createdAt.getTime() < inspectionPhotoCutoff(now).getTime();
}

export type ExpiredInspectionPhoto = {
  id: string;
  photoKey: string;
  thumbnailKey: string | null;
};

export type InspectionPhotoRetentionDeps = {
  /** Zahl aller Fotos mit `createdAt < cutoff`. */
  countExpired: (cutoff: Date) => Promise<number>;
  /** Die aeltesten faelligen Fotos, hoechstens `limit`. */
  findExpired: (cutoff: Date, limit: number) => Promise<ExpiredInspectionPhoto[]>;
  /** Loescht ein Objekt; ein schon fehlendes Objekt gilt als geloescht. Wirft bei Fehler. */
  deleteObject: (key: string) => Promise<void>;
  /** Loescht die Zeile. */
  deleteRow: (id: string) => Promise<void>;
  /** Protokoll fuer ein gescheitertes Foto. */
  onError?: (photoId: string, error: unknown) => void;
};

export type InspectionPhotoRetentionResult = {
  /** Faellige Fotos vor dem Lauf. */
  due: number;
  /** In diesem Lauf vollstaendig geloescht (Objekte und Zeile). */
  deleted: number;
  /** Gescheitert; Zeile bleibt fuer den naechsten Lauf. */
  errors: number;
};

export async function purgeExpiredInspectionPhotosWith(
  now: Date,
  deps: InspectionPhotoRetentionDeps,
): Promise<InspectionPhotoRetentionResult> {
  const cutoff = inspectionPhotoCutoff(now);
  const due = await deps.countExpired(cutoff);
  if (due === 0) return { due, deleted: 0, errors: 0 };

  const rows = await deps.findExpired(cutoff, INSPECTION_PHOTO_PURGE_BATCH);
  let deleted = 0;
  let errors = 0;
  for (const row of rows) {
    try {
      await deps.deleteObject(row.photoKey);
      if (row.thumbnailKey) await deps.deleteObject(row.thumbnailKey);
      await deps.deleteRow(row.id);
      deleted++;
    } catch (error) {
      errors++;
      deps.onError?.(row.id, error);
    }
  }
  return { due, deleted, errors };
}
