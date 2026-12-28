import "server-only";

import { asc, count, eq, lt } from "drizzle-orm";
import { FilesError } from "files-sdk";

import { db, inspectionPhotos } from "@louez/db";

import { getImageFiles } from "@/lib/storage/files";

import { purgeExpiredInspectionPhotosWith } from "./photo-retention-core";

/**
 * Taeglicher Cron-Schritt: Protokollfotos aelter als 730 Tage loeschen.
 * Regel und Reihenfolge stehen in photo-retention-core.ts. Objekte werden so
 * geloescht wie beim Entfernen eines Entwurfsfotos im Dashboard
 * (getImageFiles().delete, NotFound zaehlt als schon geloescht).
 */
export async function purgeExpiredInspectionPhotos(now = new Date()) {
  return purgeExpiredInspectionPhotosWith(now, {
    countExpired: async (cutoff) => {
      const [row] = await db
        .select({ value: count() })
        .from(inspectionPhotos)
        .where(lt(inspectionPhotos.createdAt, cutoff));
      return row?.value ?? 0;
    },
    findExpired: (cutoff, limit) =>
      db
        .select({
          id: inspectionPhotos.id,
          photoKey: inspectionPhotos.photoKey,
          thumbnailKey: inspectionPhotos.thumbnailKey,
        })
        .from(inspectionPhotos)
        .where(lt(inspectionPhotos.createdAt, cutoff))
        .orderBy(asc(inspectionPhotos.createdAt))
        .limit(limit),
    deleteObject: async (key) => {
      try {
        await getImageFiles().delete(key);
      } catch (error) {
        if (error instanceof FilesError && error.code === "NotFound") return;
        throw error;
      }
    },
    deleteRow: async (id) => {
      await db.delete(inspectionPhotos).where(eq(inspectionPhotos.id, id));
    },
    onError: (photoId, error) => {
      console.error("[inspection-photo-retention] Foto konnte nicht geloescht werden", { photoId, error });
    },
  });
}
