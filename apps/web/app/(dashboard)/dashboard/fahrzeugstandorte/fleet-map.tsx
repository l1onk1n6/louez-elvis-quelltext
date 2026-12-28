"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { AttributionControl, Map as MapGl, Marker, NavigationControl, Popup } from "@vis.gl/react-maplibre";

import { DEFAULT_MAP_CENTER, getOpenFreeMapStyleUrl } from "@/lib/maplibre/map-config";

import { assignPajDevice } from "./actions";
import type { VehiclePosition } from "./data";

type Vehicle = {
  key: string;
  name: string;
  identifier: string | null;
  quantity: number;
  assignable: boolean;
  deviceId: string | null;
  position: VehiclePosition | null;
};

function positionText(position: VehiclePosition | null) {
  if (!position) return "Kein Standort bekannt";
  return position.source + " · " + new Intl.DateTimeFormat("de-CH", {
    timeZone: "Europe/Zurich",
    dateStyle: "short",
    timeStyle: "short",
  }).format(position.timestamp);
}

function Assignment({ vehicle, devices }: {
  vehicle: Vehicle;
  devices: Array<{ id: string; label: string }>;
}) {
  const [pending, startTransition] = useTransition();
  const [status, setStatus] = useState("");
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        const formData = new FormData(event.currentTarget);
        startTransition(async () => {
          try {
            const result = await assignPajDevice(formData);
            setStatus(result.error ?? "Gespeichert");
          } catch {
            setStatus("Die Zuordnung konnte nicht gespeichert werden.");
          }
        });
      }}
    >
      <input type="hidden" name="vehicleKey" value={vehicle.key} />
      <select
        key={vehicle.deviceId}
        name="deviceId"
        defaultValue={vehicle.deviceId ?? ""}
        aria-label={vehicle.name + " – PAJ-Gerät"}
        className="min-w-0 max-w-full rounded-md border bg-background px-2 py-2"
      >
        <option value="">Ohne PAJ</option>
        {vehicle.deviceId && !devices.some((d) => d.id === vehicle.deviceId) && (
          <option value={vehicle.deviceId}>Gerät {vehicle.deviceId}</option>
        )}
        {devices.map((device) => <option key={device.id} value={device.id}>{device.label}</option>)}
      </select>
      <button type="submit" disabled={pending} className="rounded-md border px-3 py-2 disabled:opacity-50">
        {pending ? "Speichert …" : "Speichern"}
      </button>
      {status && <span role="status" className="text-sm text-muted-foreground">{status}</span>}
    </form>
  );
}

export function FleetMap({ vehicles, devices, canAssign }: {
  vehicles: Vehicle[];
  devices: Array<{ id: string; label: string }>;
  canAssign: boolean;
}) {
  const router = useRouter();
  const [refreshing, refresh] = useTransition();
  const [selected, setSelected] = useState<string | null>(null);
  const markers = useMemo(() => vehicles.flatMap((vehicle) =>
    vehicle.position ? [{ ...vehicle, position: vehicle.position }] : []), [vehicles]);
  const selectedMarker = markers.find((vehicle) => vehicle.key === selected);
  const center = markers[0]?.position;
  return (
    <>
      <button type="button" disabled={refreshing} onClick={() => refresh(() => router.refresh())} className="rounded-md border px-3 py-2">
        {refreshing ? "Aktualisiert …" : "Standorte aktualisieren"}
      </button>
      <section aria-label="Karte mit Fahrzeugstandorten" className="h-[440px] overflow-hidden rounded-xl border bg-muted">
        <MapGl
          initialViewState={{
            longitude: center?.lng ?? DEFAULT_MAP_CENTER.longitude,
            latitude: center?.lat ?? DEFAULT_MAP_CENTER.latitude,
            zoom: center ? 8 : 6,
          }}
          onLoad={(event) => {
            if (markers.length < 2) return;
            const latitudes = markers.map(({ position }) => position.lat);
            const longitudes = markers.map(({ position }) => position.lng);
            event.target.fitBounds([
              [Math.min(...longitudes), Math.min(...latitudes)],
              [Math.max(...longitudes), Math.max(...latitudes)],
            ], { padding: 50, maxZoom: 15, duration: 0 });
          }}
          mapStyle={getOpenFreeMapStyleUrl(false)}
          attributionControl={false}
          style={{ width: "100%", height: "100%" }}
        >
          <NavigationControl showCompass={false} />
          <AttributionControl position="bottom-left" compact={false} />
          {markers.map(({ key, name, position }) => (
            <Marker key={key} longitude={position.lng} latitude={position.lat}>
              <button
                type="button"
                aria-label={name + " – " + positionText(position)}
                onClick={() => setSelected(key)}
                className={position.source === "PAJ"
                  ? "h-5 w-5 rounded-full border-2 border-white bg-blue-700 shadow-md"
                  : "h-5 w-5 rounded-full border-2 border-white bg-emerald-700 shadow-md"}
              />
            </Marker>
          ))}
          {selectedMarker && (
            <Popup latitude={selectedMarker.position.lat} longitude={selectedMarker.position.lng} closeOnClick={false} onClose={() => setSelected(null)}>
              <p className="font-semibold text-neutral-900">{selectedMarker.name} {selectedMarker.identifier}</p>
              <p className="text-neutral-700">{positionText(selectedMarker.position)}</p>
            </Popup>
          )}
        </MapGl>
      </section>
      <p className="text-sm text-muted-foreground">Blau markiert PAJ-Positionen. Grün markiert die vom Kunden gemeldete Abhol- oder Rückgabeposition.</p>
      <ul className="divide-y rounded-xl border">
        {vehicles.map((vehicle) => (
          <li key={vehicle.key} className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div>
              <p className="font-medium">{vehicle.name} {vehicle.identifier}</p>
              <p className="text-sm text-muted-foreground">{positionText(vehicle.position)}</p>
              {!vehicle.assignable && <p className="text-sm text-muted-foreground">{vehicle.quantity} Stück ohne Einzelverfolgung</p>}
            </div>
            {canAssign && vehicle.assignable && <Assignment vehicle={vehicle} devices={devices} />}
          </li>
        ))}
      </ul>
    </>
  );
}
