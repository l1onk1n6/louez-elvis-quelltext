import { and, eq, inArray, lte } from "drizzle-orm";

import { customerIntakeDocuments, db, marketplaceLicenseUploads, quickRentalRequests, reservations } from "@louez/db";

export async function purgeExpiredCustomerIntakeDocuments(now = new Date()) {
  const expired = await db.query.customerIntakeDocuments.findMany({
    where: lte(customerIntakeDocuments.deleteAfter, now),
    columns: { id: true, quickRentalRequestId: true },
  });
  if (expired.length === 0) return 0;

  // A rental may run past its planned return date. Keep the encrypted scans
  // while a linked vehicle is still out; status completion starts the 8-week
  // retention clock again using the actual completion date.
  const ongoingRequests = await db
    .select({ id: quickRentalRequests.id })
    .from(quickRentalRequests)
    .innerJoin(reservations, eq(reservations.id, quickRentalRequests.reservationId))
    .where(and(
      inArray(quickRentalRequests.id, expired.map((row) => row.quickRentalRequestId)),
      eq(reservations.status, "ongoing"),
    ));
  const ongoingIds = new Set(ongoingRequests.map((row) => row.id));
  const expiredIds = expired
    .filter((row) => !ongoingIds.has(row.quickRentalRequestId))
    .map((row) => row.id);
  if (expiredIds.length === 0) return 0;

  const result = await db.delete(customerIntakeDocuments).where(inArray(customerIntakeDocuments.id, expiredIds));
  return result[0].affectedRows;
}

/*
 * Fuehrerschein-Scans aus dem zweiten Schritt der Online-Buchung.
 *
 * Solange `reservation_id` leer ist, hat der Kunde abgebrochen (oder der Hold
 * ist gescheitert): dann laeuft eine kurze Frist von zwei Stunden und der Scan
 * verschwindet von selbst -- ohne dass irgendwo eine Reservierung entstanden
 * ist. Mit Reservierung gilt dieselbe Aufbewahrung wie am Schalter; die
 * Verlaengerung setzt der Hold.
 *
 * Laeuft stuendlich, nicht taeglich: ein Ausweisdokument ohne Zweck soll nicht
 * bis zum naechsten Morgen liegen bleiben.
 */
export async function purgeExpiredMarketplaceLicenseUploads(now = new Date()) {
  const result = await db
    .delete(marketplaceLicenseUploads)
    .where(lte(marketplaceLicenseUploads.deleteAfter, now));
  return result[0].affectedRows;
}
