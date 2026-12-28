/**
 * Elvis (Wunsch GPS-Abholort, Stefan 21.12.2026): Koordinaten zum Abholort, den das
 * Personal im Formular "Kundenlink erstellen" bzw. "Bearbeiten" eintraegt.
 *
 * Reihenfolge: (1) Standort vom Handy ("Aktuellen Standort uebernehmen"), sonst
 * (2) Umwandlung der eingetippten Adresse ueber geo.admin.ch. Schlaegt (2) fehl, bleibt
 * die Adresse ohne Koordinaten -- dann erscheint kein Punkt auf der Fahrzeugstandort-Karte,
 * das Formular zeigt einen Hinweis. Ohne Abholort gibt es keine Koordinaten.
 */
import { geocodeSwissAddress, isValidPoint, type GeoPoint } from "../geo/geo-admin";

export type StaffPickupGeocode = "none" | "gps" | "geocoded" | "failed";

export type StaffPickupLocation = {
  pickupLatitude: string | null;
  pickupLongitude: string | null;
  geocode: StaffPickupGeocode;
};

export async function resolveStaffPickupLocation(
  address: string | null,
  gps?: { latitude?: unknown; longitude?: unknown } | null,
  geocode: (address: string) => Promise<GeoPoint | null> = (value) => geocodeSwissAddress(value),
): Promise<StaffPickupLocation> {
  if (!address) return { pickupLatitude: null, pickupLongitude: null, geocode: "none" };
  if (gps && isValidPoint({ latitude: gps.latitude, longitude: gps.longitude })) {
    return {
      pickupLatitude: (gps.latitude as number).toFixed(7),
      pickupLongitude: (gps.longitude as number).toFixed(7),
      geocode: "gps",
    };
  }
  const point = await geocode(address).catch(() => null);
  if (!point || !isValidPoint(point)) return { pickupLatitude: null, pickupLongitude: null, geocode: "failed" };
  return {
    pickupLatitude: point.latitude.toFixed(7),
    pickupLongitude: point.longitude.toFixed(7),
    geocode: "geocoded",
  };
}
