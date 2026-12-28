import { and, eq, isNull } from "drizzle-orm";
import { customerRentalSelfService, type db as Database } from "@louez/db";

const journeys = customerRentalSelfService;

/**
 * Ein Selbstmiete-Vorgang darf geloescht werden, solange der Kunde noch nichts
 * getan hat: Status `awaiting_customer`, keine Unterschrift, keine AGB-Zustimmung,
 * keine Reservierung.
 *
 * Mit dem Absenden der Abholung setzt `submitStammkundenmieteCustomer` den
 * Status in derselben Transaktion auf `processing` und schreibt Unterschrift
 * und `terms_accepted_at`. Scheitert danach das Anlegen der Reservierung, setzt
 * es alles zurueck auf `awaiting_customer` und loescht Unterschrift und
 * Zustimmung wieder -- der Vorgang wartet dann wirklich wieder auf den Kunden.
 * Die drei Zusatzbedingungen fangen jeden Zwischenstand ab, in dem das nicht so
 * ist.
 */
export function isSelfServiceJourneyDeletable(journey: {
  status: string;
  reservationId: string | null;
  termsAcceptedAt: Date | null;
  pickupSignature: string | null;
}): boolean {
  return journey.status === "awaiting_customer" &&
    journey.reservationId === null &&
    journey.termsAcceptedAt === null &&
    journey.pickupSignature === null;
}

export type DeleteSelfServiceResult =
  | { success: true; parentId: string | null }
  | { error: "notFound" | "alreadyStarted" };

/**
 * Loescht einen wartenden Vorgang samt Token (die Zeile traegt Hash und
 * verschluesselten Token). Ist es eine Verlaengerung, verliert der Elternvorgang
 * seinen Verweis darauf, damit seine Seite keinen toten Link mehr anbietet.
 *
 * Das Loeschen selbst haengt alle Bedingungen an die WHERE-Klausel: hat der
 * Kunde zwischen Lesen und Loeschen unterschrieben, trifft es keine Zeile und
 * meldet `alreadyStarted`.
 */
export async function deleteAwaitingSelfServiceJourney(
  database: typeof Database,
  storeId: string,
  journeyId: string,
): Promise<DeleteSelfServiceResult> {
  if (typeof journeyId !== "string" || journeyId.length === 0 || journeyId.length > 21) return { error: "notFound" };
  return database.transaction(async (tx) => {
    const [journey] = await tx.select({
      id: journeys.id,
      parentId: journeys.parentId,
      status: journeys.status,
      reservationId: journeys.reservationId,
      termsAcceptedAt: journeys.termsAcceptedAt,
      pickupSignature: journeys.pickupSignature,
    }).from(journeys)
      .where(and(eq(journeys.id, journeyId), eq(journeys.storeId, storeId)))
      .limit(1)
      .for("update");
    if (!journey) return { error: "notFound" as const };
    if (!isSelfServiceJourneyDeletable(journey)) return { error: "alreadyStarted" as const };

    const [deleted] = await tx.delete(journeys).where(and(
      eq(journeys.id, journey.id),
      eq(journeys.storeId, storeId),
      eq(journeys.status, "awaiting_customer"),
      isNull(journeys.reservationId),
      isNull(journeys.termsAcceptedAt),
      isNull(journeys.pickupSignature),
    ));
    if (deleted.affectedRows !== 1) return { error: "alreadyStarted" as const };

    if (journey.parentId) {
      await tx.update(journeys).set({ childTokenEncrypted: null, childTokenIv: null, updatedAt: new Date() })
        .where(and(eq(journeys.id, journey.parentId), eq(journeys.storeId, storeId)));
    }
    return { success: true as const, parentId: journey.parentId };
  });
}
