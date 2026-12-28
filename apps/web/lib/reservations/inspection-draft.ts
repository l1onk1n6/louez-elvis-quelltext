/**
 * Ein liegengebliebener Protokoll-Entwurf darf weitergehen.
 *
 * Scheitert eine Abholung an einer Pruefung -- fehlender Fuehrerausweis,
 * fehlendes Pflichtfoto, Rueckgabestand unter dem Abholstand --, dann ist der
 * Entwurf bereits angelegt und die Abholung nur halb erfasst. Das Anlegen
 * (createInspection) verwendet so einen Entwurf ausdruecklich wieder; die
 * Abholseite muss ihn deshalb auch wieder zum Assistenten durchlassen, statt
 * die Nur-Lese-Ansicht zu zeigen. Sonst steht der Mitarbeiter am Fahrzeug vor
 * einer Ansicht ohne Eingabefeld und kommt nicht weiter.
 *
 * Reine Funktionen ohne Datenbank- und Netzzugriff, damit sie vollstaendig
 * durchgerechnet werden koennen.
 */

/** Staende, in denen ein Protokoll fertig ist und nur noch gelesen wird. */
export const FINISHED_INSPECTION_STATUSES = ["completed", "signed"] as const;

/**
 * Der einzige Stand, an dem weitergearbeitet werden darf. Ausdruecklich eine
 * Positivliste: kaeme morgen ein neuer Stand hinzu, waere er mit einer
 * Negativliste automatisch ueberschreibbar. Lieber nur lesen.
 */
export const RESUMABLE_INSPECTION_STATUSES = ["draft"] as const;

/** Zustandsstufen, wie die Datenbank sie fuehrt. */
export type InspectionCondition = "excellent" | "good" | "fair" | "damaged";

/** Zustandsstufen, wie der Assistent sie anzeigt. */
export type QuickCondition = "ok" | "wear" | "damage";

/**
 * Darf an diesem Protokoll weitergearbeitet werden? Nur ein Entwurf darf das.
 * Ein unbekannter Stand gilt als fertig: lieber nur lesen als ein
 * abgeschlossenes Protokoll ueberschreiben.
 */
export function isInspectionResumable(status: string | null | undefined): boolean {
  if (!status) return false;
  return (RESUMABLE_INSPECTION_STATUSES as readonly string[]).includes(status);
}

/** Gegenstueck zu quickToFullCondition im Assistenten. */
export function fullToQuickCondition(condition: string | null | undefined): QuickCondition {
  switch (condition) {
    case "damaged":
      return "damage";
    case "fair":
      return "wear";
    default:
      // excellent, good und alles Unbekannte: der Assistent startet auf "ok".
      return "ok";
  }
}

/**
 * Der Schluessel, unter dem der Assistent einen Posten fuehrt. Ohne
 * Einzelstueck ist es die Reservierungsposition, mit Einzelstueck die
 * Kombination -- genau wie die Seite ihre formattedItems bildet.
 */
export function inspectionDraftKey(params: {
  reservationItemId: string;
  productUnitId?: string | null;
}): string {
  return params.productUnitId
    ? `${params.reservationItemId}-${params.productUnitId}`
    : params.reservationItemId;
}

export type DraftPhotoRow = {
  id: string;
  photoKey: string;
  photoUrl: string;
  thumbnailKey?: string | null;
  thumbnailUrl?: string | null;
  caption?: string | null;
};

export type DraftItemRow = {
  reservationItemId: string;
  productUnitId?: string | null;
  overallCondition?: string | null;
  notes?: string | null;
  photos: DraftPhotoRow[];
};

export type InitialInspection = {
  condition: QuickCondition;
  notes: string;
  photos: Array<{
    id: string;
    key: string;
    url: string;
    thumbnailKey?: string;
    thumbnailUrl?: string;
    caption?: string;
  }>;
};

/**
 * Baut aus den gespeicherten Entwurfszeilen den Anfangszustand des
 * Assistenten. Damit bleiben Zustand, Bemerkung und vor allem die schon
 * erfassten Fotos erhalten -- ein gescheiterter Versuch kostet den
 * Mitarbeiter dann nicht sechs neue Aufnahmen.
 */
export function buildInitialInspections(
  rows: DraftItemRow[],
): Record<string, InitialInspection> {
  const out: Record<string, InitialInspection> = {};
  for (const row of rows) {
    out[inspectionDraftKey(row)] = {
      condition: fullToQuickCondition(row.overallCondition),
      notes: row.notes ?? "",
      photos: row.photos.map((photo) => ({
        id: photo.id,
        key: photo.photoKey,
        url: photo.photoUrl,
        // Die Vorschau muss mitwandern, sonst verliert ein wiederaufgenommener
        // Entwurf sie beim erneuten Speichern.
        ...(photo.thumbnailKey ? { thumbnailKey: photo.thumbnailKey } : {}),
        ...(photo.thumbnailUrl ? { thumbnailUrl: photo.thumbnailUrl } : {}),
        ...(photo.caption ? { caption: photo.caption } : {}),
      })),
    };
  }
  return out;
}
