/**
 * Eigenstaendige Anmietung: gehoert der Vorgang zum Store aus dem Pfad?
 *
 * Die Seite /[slug]/stammkundenmiete/[token] sucht den Vorgang nur innerhalb
 * des Stores aus dem Pfad. Die Server-Aktionen dahinter suchten bisher allein
 * ueber das Token -- das Kuerzel aus dem Pfad spielte keine Rolle. Ein Zugriff
 * auf fremde Daten entstand dadurch nicht (alle Schreibvorgaenge nehmen die
 * Store-Kennung aus dem Vorgang), aber Seite und Aktionen beantworteten
 * dieselbe Frage verschieden. Jetzt pruefen beide gleich.
 *
 * Ohne DB-Zugriff, damit der Test die Regel laden kann.
 */
export function isValidStoreSlugInput(storeSlug: unknown): storeSlug is string {
  return typeof storeSlug === "string" && storeSlug.trim().length > 0 && storeSlug.length <= 255;
}

/** Nur ein eindeutiger, gleicher Store zaehlt; fehlt eine Seite, gehoert nichts dazu. */
export function journeyBelongsToStore(
  journeyStoreId: string | null | undefined,
  storeId: string | null | undefined,
): boolean {
  return Boolean(journeyStoreId && storeId && journeyStoreId === storeId);
}
