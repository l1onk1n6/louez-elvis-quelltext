/**
 * Welche SMTP-Zugangsdaten der Mailversand der Instanz benutzt.
 *
 * Der Versand in @louez/email kennt nur EINEN Satz Zugangsdaten fuer die ganze
 * Instanz. Beim Start nahm er bisher die zuletzt geaenderte Zeile irgendeines
 * Stores, und jedes Speichern -- egal aus welchem Store -- ueberschrieb ihn.
 * Bei mehr als einem Store versandte damit Store A mit den Daten von Store B.
 *
 * Jetzt gilt deterministisch der Store, den die Instanz auch an der Wurzel
 * ausliefert: der aelteste fertig eingerichtete (dieselbe Regel wie
 * /api/standalone/store und resolveStoreFromHost). Nur dessen Daten werden
 * aktiv, beim Start wie beim Speichern.
 *
 * Ohne DB-Zugriff, damit der Test die Regel pruefen kann; die Abfragen
 * reicht smtp-settings.ts herein.
 */
export type SmtpInstanceDeps<S> = {
  /** Kennung des Stores, den die Instanz ausliefert, oder null. */
  findInstanceStoreId: () => Promise<string | null>;
  /** Gespeicherte Zugangsdaten GENAU dieses Stores. */
  readSettings: (storeId: string) => Promise<S | null>;
  /** Macht Zugangsdaten fuer den Versand aktiv. */
  apply: (settings: S) => void;
};

export async function loadInstanceSmtpSettings<S>(
  deps: SmtpInstanceDeps<S>,
): Promise<"applied" | "no-store" | "no-settings"> {
  const storeId = await deps.findInstanceStoreId();
  if (!storeId) return "no-store";
  const settings = await deps.readSettings(storeId);
  if (!settings) return "no-settings";
  deps.apply(settings);
  return "applied";
}

/** Nach dem Speichern: aktiv nur, wenn der speichernde Store der der Instanz ist. */
export async function applySavedSmtpSettings<S>(
  storeId: string,
  settings: S,
  deps: Pick<SmtpInstanceDeps<S>, "findInstanceStoreId" | "apply">,
): Promise<boolean> {
  const instanceStoreId = await deps.findInstanceStoreId();
  if (!instanceStoreId || instanceStoreId !== storeId) return false;
  deps.apply(settings);
  return true;
}
