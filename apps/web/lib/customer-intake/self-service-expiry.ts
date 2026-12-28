/**
 * Gueltigkeit eines Selbstbedienungs-Links.
 *
 * Der Link ist ein Zugangsmittel ohne zweiten Faktor und liegt oft dauerhaft
 * in einem SMS- oder WhatsApp-Verlauf. Vorher galt pauschal ein Jahr; jetzt
 * endet er kurz nach der Miete. Ohne bekanntes Mietende gilt die Frist der
 * Kundensitzung (30 Tage), nie mehr.
 *
 * Bezug im Projekt: Fast-Track-Aufnahmelinks 14 Tage, Kundensitzung 30 Tage.
 * Der Kundenbereich gibt den Link jederzeit neu aus
 * (/account/self-service/{rentalId}), ein Dauer-Link ist also nicht noetig.
 */
const TAG_MS = 24 * 60 * 60 * 1000;
export const SELF_SERVICE_NACHLAUF_TAGE = 14;
export const SELF_SERVICE_OHNE_ENDE_TAGE = 30;

export function selfServiceTokenExpiresAt(endDate: Date | string | null | undefined): Date {
  const jetzt = Date.now();
  const mindestens = jetzt + SELF_SERVICE_NACHLAUF_TAGE * TAG_MS;
  if (!endDate) return new Date(jetzt + SELF_SERVICE_OHNE_ENDE_TAGE * TAG_MS);
  const ende = endDate instanceof Date ? endDate : new Date(endDate);
  if (!Number.isFinite(ende.getTime())) {
    return new Date(jetzt + SELF_SERVICE_OHNE_ENDE_TAGE * TAG_MS);
  }
  // Mietende plus Nachlauf fuer die Rueckgabe, aber nie kuerzer als der
  // Nachlauf selbst (sonst ist ein Link fuer eine abgelaufene Miete, der
  // gerade neu ausgegeben wird, sofort wertlos).
  return new Date(Math.max(ende.getTime() + SELF_SERVICE_NACHLAUF_TAGE * TAG_MS, mindestens));
}
