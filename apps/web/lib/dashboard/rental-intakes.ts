import "server-only";

import {
  customerRentalSelfService,
  customers,
  db,
  products,
  quickRentalRequests,
  reservationItems,
  reservations,
} from "@louez/db";
import { and, desc, eq, inArray, sql } from "drizzle-orm";

import {
  HOME_RENTAL_INTAKES_MAX,
  needsCollisionCheck,
  toRentalIntakeRow,
  type RentalIntakeRow,
} from "./util.rental-intakes";

/** Offene Mietanfragen des Ladens (noch keine Reservierung), neueste zuerst -- wie elvis.13. */
export async function getOpenRentalIntakes(storeId: string): Promise<RentalIntakeRow[]> {
  const rows = await db
    .select({
      id: quickRentalRequests.id,
      category: quickRentalRequests.vehicleCategory,
      productName: products.name,
      firstName: customers.firstName,
      lastName: customers.lastName,
      startDate: quickRentalRequests.startDate,
      endDate: quickRentalRequests.endDate,
      intakeSubmittedAt: quickRentalRequests.customerIntakeSubmittedAt,
      submittedContact: quickRentalRequests.submittedContact,
    })
    .from(quickRentalRequests)
    .leftJoin(products, eq(quickRentalRequests.productId, products.id))
    .leftJoin(customers, eq(quickRentalRequests.customerId, customers.id))
    .where(and(eq(quickRentalRequests.storeId, storeId), eq(quickRentalRequests.status, "active")))
    .orderBy(desc(quickRentalRequests.createdAt))
    .limit(HOME_RENTAL_INTAKES_MAX);
  return rows.map(toRentalIntakeRow);
}

export type ExtensionConflict = { id: string; reservationId: string | null; activeCollisionIds: string[] };

/**
 * Verlaengerungen der Selbstmiete, deren gemerkte Kollisionen noch bestehen:
 * eine offene/bestaetigte/laufende Buchung desselben Fahrzeugs ueberschneidet
 * den Verlaengerungszeitraum. Der Kunde hat die Kollision nicht gesehen.
 */
export async function getExtensionConflicts(storeId: string): Promise<ExtensionConflict[]> {
  const segments = await db.query.customerRentalSelfService.findMany({
    columns: { id: true, reservationId: true, productId: true, collisionReservationIds: true, startDate: true, endDate: true },
    where: and(
      eq(customerRentalSelfService.storeId, storeId),
      eq(customerRentalSelfService.segmentKind, "extension"),
      inArray(customerRentalSelfService.status, ["active", "completed"]),
    ),
    limit: 20,
  });
  const conflicts = await Promise.all(
    segments.map(async (segment) => {
      if (!needsCollisionCheck(segment)) return null;
      const unresolved = await db
        .select({ id: reservations.id })
        .from(reservations)
        .innerJoin(reservationItems, eq(reservationItems.reservationId, reservations.id))
        .where(
          and(
            inArray(reservations.id, segment.collisionReservationIds),
            eq(reservations.storeId, storeId),
            eq(reservationItems.productId, segment.productId),
            inArray(reservations.status, ["pending", "confirmed", "ongoing"]),
            sql`${reservations.startDate} < ${segment.endDate}`,
            sql`${reservations.endDate} > ${segment.startDate}`,
          ),
        )
        .limit(10);
      return unresolved.length
        ? { id: segment.id, reservationId: segment.reservationId, activeCollisionIds: unresolved.map((row) => row.id) }
        : null;
    }),
  );
  return conflicts.filter((item): item is ExtensionConflict => item !== null);
}
