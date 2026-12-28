import "server-only";

import { and, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";

import { customerRentalSelfService, db, inspections, reservationItems, type Transaction } from "@louez/db";

export async function getLatestReturnOdometer(params: {
  storeId: string;
  productIds: string[];
  excludeReservationId?: string;
}, database: Pick<Transaction, "select"> = db): Promise<number | null> {
  if (params.productIds.length === 0) return null;

  const conditions = [
    eq(inspections.storeId, params.storeId),
    eq(inspections.type, "return"),
    inArray(inspections.status, ["completed", "signed"]),
    isNotNull(inspections.odometerKm),
    inArray(reservationItems.productId, params.productIds),
  ];
  if (params.excludeReservationId) conditions.push(ne(inspections.reservationId, params.excludeReservationId));

  const journey = customerRentalSelfService;
  const selfServiceConditions = [
    eq(journey.storeId, params.storeId),
    eq(journey.status, "completed"),
    isNotNull(journey.returnOdometerKm),
    inArray(journey.productId, params.productIds),
  ];
  if (params.excludeReservationId) {
    selfServiceConditions.push(ne(journey.reservationId, params.excludeReservationId));
  }

  const [[row], [customerRow]] = await Promise.all([
    database
    .select({ odometerKm: sql<number | null>`max(${inspections.odometerKm})` })
    .from(inspections)
    .innerJoin(reservationItems, eq(reservationItems.reservationId, inspections.reservationId))
      .where(and(...conditions)),
    database.select({ odometerKm: sql<number | null>`max(${journey.returnOdometerKm})` })
      .from(journey)
      .where(and(...selfServiceConditions)),
  ]);

  const recorded = [row?.odometerKm, customerRow?.odometerKm]
    .filter((value) => value != null)
    .map(Number);
  return recorded.length ? Math.max(...recorded) : null;
}

export async function validateOdometerAgainstPreviousReturn(params: {
  storeId: string;
  productIds: string[];
  odometerKm: number;
  excludeReservationId?: string;
}, database: Pick<Transaction, "select"> = db) {
  const previousReturnOdometerKm = await getLatestReturnOdometer(params, database);
  return {
    valid: previousReturnOdometerKm === null || params.odometerKm >= previousReturnOdometerKm,
    previousReturnOdometerKm,
  };
}
