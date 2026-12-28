import "server-only";

import {
  categories,
  customerRentalSelfService,
  db,
  pajVehicleAssignments,
  products,
  productUnits,
  reservationItems,
  reservationItemUnits,
  reservations,
} from "@louez/db";
import { and, eq, inArray, isNotNull, ne, or } from "drizzle-orm";

import { getMileageCategoryKind } from "@/lib/reservations/mileage";

export type PositionSource = "PAJ" | "Abholung" | "Rückgabe";
export type VehiclePosition = {
  lat: number;
  lng: number;
  timestamp: number;
  source: PositionSource;
};

export async function listVehicles(storeId: string) {
  const rows = await db
    .select({
      productId: products.id,
      name: products.name,
      quantity: products.quantity,
      category: categories.name,
      unitId: productUnits.id,
      identifier: productUnits.identifier,
    })
    .from(products)
    .leftJoin(categories, and(eq(categories.id, products.categoryId), eq(categories.storeId, storeId)))
    .leftJoin(productUnits, and(eq(productUnits.productId, products.id), eq(productUnits.lifecycleStatus, "active")))
    .where(and(eq(products.storeId, storeId), ne(products.status, "archived")))
    .orderBy(products.name, productUnits.identifier);
  return rows.filter(({ category }) => {
    const kind = getMileageCategoryKind(category);
    return kind === "car" || kind === "transporter";
  }).map((row) => ({
    ...row,
    vehicleKey: row.unitId ? "unit:" + row.unitId : "product:" + row.productId,
    assignable: row.unitId !== null || row.quantity === 1,
  }));
}

export function positionFromReport(
  latitude: string | null,
  longitude: string | null,
  eventAt: Date | null,
  source: "Abholung" | "Rückgabe",
): VehiclePosition | null {
  if (!latitude?.trim() || !longitude?.trim() || !eventAt) return null;
  const lat = Number(latitude);
  const lng = Number(longitude);
  const timestamp = eventAt.getTime();
  if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lng) || Math.abs(lng) > 180 || !Number.isFinite(timestamp)) return null;
  return { lat, lng, timestamp, source };
}

export function newestPosition(...points: Array<VehiclePosition | null | undefined>): VehiclePosition | null {
  return points.reduce<VehiclePosition | null>((latest, point) =>
    point && (!latest || point.timestamp > latest.timestamp) ? point : latest, null);
}

export async function listReportedPositions(storeId: string, productIds: string[]) {
  const positions = new Map<string, VehiclePosition>();
  if (!productIds.length) return positions;
  const c = customerRentalSelfService;
  const rows = await db.select({
    productId: c.productId,
    unitId: reservationItemUnits.productUnitId,
    pickupLat: c.pickupLatitude,
    pickupLng: c.pickupLongitude,
    returnLat: c.returnLatitude,
    returnLng: c.returnLongitude,
    pickedUpAt: reservations.pickedUpAt,
    returnedAt: reservations.returnedAt,
    segmentKind: c.segmentKind,
  })
    .from(c)
    .innerJoin(reservations, and(eq(reservations.id, c.reservationId), eq(reservations.storeId, storeId), ne(reservations.status, "cancelled")))
    .innerJoin(reservationItems, and(eq(reservationItems.reservationId, reservations.id), eq(reservationItems.productId, c.productId)))
    .leftJoin(reservationItemUnits, eq(reservationItemUnits.reservationItemId, reservationItems.id))
    .where(and(
      eq(c.storeId, storeId),
      inArray(c.productId, productIds),
      or(isNotNull(c.pickupLatitude), isNotNull(c.returnLatitude)),
    ));
  for (const row of rows) {
    const key = row.unitId ? "unit:" + row.unitId : "product:" + row.productId;
    const latest = newestPosition(
      positions.get(key),
      positionFromReport(row.returnLat, row.returnLng, row.returnedAt, "Rückgabe"),
      row.segmentKind === "initial"
        ? positionFromReport(row.pickupLat, row.pickupLng, row.pickedUpAt, "Abholung")
        : null,
    );
    if (latest) positions.set(key, latest);
  }
  return positions;
}

export async function listAssignments(storeId: string) {
  return db.select().from(pajVehicleAssignments).where(eq(pajVehicleAssignments.storeId, storeId));
}
