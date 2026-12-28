import { notFound } from "next/navigation";

import { getPajFleet, pajIsConfigured } from "@/lib/integrations/paj/client";
import { currentUserHasPermission, getCurrentStore } from "@/lib/store-context";

import { listAssignments, listReportedPositions, listVehicles, newestPosition, type VehiclePosition } from "./data";
import { FleetMap } from "./fleet-map";

export const instant = false;

export default async function FahrzeugstandortePage() {
  const store = await getCurrentStore();
  if (!store || !(await currentUserHasPermission("manage_settings"))) notFound();

  const [vehicles, assignments, paj] = await Promise.all([
    listVehicles(store.id),
    listAssignments(store.id),
    getPajFleet(store.slug),
  ]);
  const reported = await listReportedPositions(store.id, [...new Set(vehicles.map((row) => row.productId))]);
  const devicesByVehicle = new Map(assignments.map((row) => [row.vehicleKey, row.deviceId]));
  const trackerPositions = new Map<string, VehiclePosition>();
  for (const point of paj.fleet?.positions ?? []) {
    trackerPositions.set(point.deviceId, newestPosition(trackerPositions.get(point.deviceId), { ...point, source: "PAJ" })!);
  }

  return (
    <main className="mx-auto max-w-6xl space-y-4 p-4 md:p-8">
      <h1 className="text-2xl font-semibold">Fahrzeugstandorte</h1>
      {pajIsConfigured(store.slug) ? !paj.available && (
        <p role="status" className="rounded-lg border p-3">PAJ ist zurzeit nicht erreichbar. Louez zeigt die letzten verfügbaren Positionen.</p>
      ) : (
        <p role="status" className="rounded-lg border p-3">PAJ ist noch nicht verbunden. Gemeldete Abhol- und Rückgabepositionen sind bereits verfügbar.</p>
      )}
      <FleetMap
        vehicles={vehicles.map((row) => {
          const deviceId = devicesByVehicle.get(row.vehicleKey) ?? null;
          return {
            key: row.vehicleKey,
            name: row.name,
            identifier: row.identifier,
            quantity: row.quantity,
            assignable: row.assignable,
            deviceId,
            position: newestPosition(deviceId ? trackerPositions.get(deviceId) : null, reported.get(row.vehicleKey)),
          };
        })}
        devices={paj.available ? (paj.fleet?.devices ?? []).map((device) => ({
          id: String(device.id),
          label: device.name ? device.name + " (" + device.id + ")" : "Gerät " + device.id,
        })) : []}
        canAssign={pajIsConfigured(store.slug)}
      />
    </main>
  );
}
