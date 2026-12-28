/**
 * Elvis (selbstmiete, elvis.13): Familie einer Selbstmiete (Erstmiete + Verlaengerungen)
 * sperren, zurueckziehen, abbrechen. Inhalt wortgleich elvis.13
 * `apps/web/lib/reservations/self-service-lifecycle.ts`; liegt in v3 hier, weil der
 * Statuswechsel (`changeStoreReservationStatus`) in @louez/api lebt. Die Web-Datei
 * reicht alles durch.
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { customerRentalSelfService, reservations, type Transaction } from "@louez/db";

const journeys = customerRentalSelfService;
type JourneyReference = Pick<typeof journeys.$inferSelect, "id" | "storeId" | "customerId" | "productId">;

export function findJourneyRoot<T extends { id: string; parentId: string | null }>(rows: ReadonlyMap<string, T>, id: string): T | null {
  const seen = new Set<string>();
  let current = rows.get(id);
  while (current?.parentId) {
    if (seen.has(current.id)) return null;
    seen.add(current.id);
    current = rows.get(current.parentId);
  }
  return current ?? null;
}

export async function lockSelfServiceFamily(tx: Transaction, journey: JourneyReference) {
  const scope = and(eq(journeys.storeId, journey.storeId), eq(journeys.customerId, journey.customerId), eq(journeys.productId, journey.productId));
  const pointers = await tx.select({ id: journeys.id, parentId: journeys.parentId }).from(journeys).where(scope);
  const rootPointer = findJourneyRoot(new Map(pointers.map((row) => [row.id, row])), journey.id);
  if (!rootPointer) return null;

  const [rootLock] = await tx.select({ id: journeys.id }).from(journeys)
    .where(and(scope, eq(journeys.id, rootPointer.id))).for("update");
  if (!rootLock) return null;

  // Use the family only after its root has been locked. Callers use READ COMMITTED.
  const rows = await tx.query.customerRentalSelfService.findMany({
    where: scope,
    columns: { id: true, parentId: true, status: true, reservationId: true, pickupOperatingHours: true, pickupOdometerKm: true },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  const root = byId.get(rootLock.id);
  const current = byId.get(journey.id);
  if (!root || !current) return null;
  const members = rows.filter((row) => findJourneyRoot(byId, row.id)?.id === root.id);
  return { root, current, members };
}

export async function lockOngoingSelfServiceParent(tx: Transaction, journey: JourneyReference & { parentId: string | null }) {
  if (!journey.parentId) return true;
  const family = await lockSelfServiceFamily(tx, journey);
  if (!family || family.root.status !== "active") return false;
  const parent = family.members.find((member) => member.id === journey.parentId);
  if (parent?.status !== "active" || !parent.reservationId || !family.root.reservationId) return false;
  const ids = [...new Set([parent.reservationId, family.root.reservationId])];
  const active = await tx.select({ id: reservations.id }).from(reservations)
    .where(and(eq(reservations.storeId, journey.storeId), eq(reservations.status, "ongoing"), inArray(reservations.id, ids)))
    .orderBy(reservations.id).for("update");
  return active.length === ids.length;
}

export async function revokeUnbookedSelfServiceMembers(tx: Transaction, storeId: string, ids: string[], now: Date) {
  if (!ids.length) return;
  await tx.update(journeys).set({ status: "cancelled", updatedAt: now })
    .where(and(eq(journeys.storeId, storeId), inArray(journeys.id, ids), isNull(journeys.reservationId),
      inArray(journeys.status, ["awaiting_customer", "processing", "awaiting_pickup", "extension_processing"])));
}

export async function lockReservationSelfServiceFamily(tx: Transaction, storeId: string, reservationId: string) {
  const journey = await tx.query.customerRentalSelfService.findFirst({
    where: and(eq(journeys.storeId, storeId), eq(journeys.reservationId, reservationId)),
    columns: { id: true, storeId: true, customerId: true, productId: true },
  });
  return journey ? lockSelfServiceFamily(tx, journey) : null;
}

export function hasBookedContinuation(family: NonNullable<Awaited<ReturnType<typeof lockSelfServiceFamily>>>) {
  const byId = new Map(family.members.map((row) => [row.id, row]));
  return family.members.some((member) => {
    if (member.status !== "active" || !member.reservationId) return false;
    let ancestor = member.parentId;
    while (ancestor) {
      if (ancestor === family.current.id) return true;
      ancestor = byId.get(ancestor)?.parentId ?? null;
    }
    return false;
  });
}

export async function cancelSelfServiceFamilyMember(
  tx: Transaction,
  storeId: string,
  family: NonNullable<Awaited<ReturnType<typeof lockSelfServiceFamily>>>,
  now: Date,
) {
  await revokeUnbookedSelfServiceMembers(tx, storeId, family.members.map((row) => row.id), now);
  await tx.update(journeys).set({ status: "cancelled", updatedAt: now })
    .where(and(eq(journeys.id, family.current.id), eq(journeys.storeId, storeId)));
}
