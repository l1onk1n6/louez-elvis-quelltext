import type { ReservationLocationSnapshot } from "@louez/types";

/**
 * Abholort der Selbstmiete. Seit v2.3.1-elvis.12 traegt ihn nur das Personal
 * beim Kundenlink ein (freiwillig, Freitext). Der Kunde sieht ihn nur zur
 * Information und kann ihn nicht setzen. Gespeichert wird in derselben Spalte
 * wie frueher der Kundenwert (`customer_rental_self_service.pickup_address`).
 * Der tatsaechliche Rueckgabeort (`return_address`) bleibt davon unberuehrt.
 */
export const SELF_SERVICE_PICKUP_ADDRESS_MAX = 500;

type StoredPickup = {
  pickupAddress: string | null;
  pickupLatitude: string | null;
  pickupLongitude: string | null;
};

/** Eingabe des Personals pruefen: leer = kein Abholort, sonst hoechstens 500 Zeichen. */
export function normalizeStaffPickupAddress(value: unknown): { ok: true; value: string | null } | { ok: false } {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false };
  const trimmed = value.trim();
  if (!trimmed) return { ok: true, value: null };
  if (trimmed.length > SELF_SERVICE_PICKUP_ADDRESS_MAX) return { ok: false };
  return { ok: true, value: trimmed };
}

/**
 * Abholort beim Absenden durch den Kunden: immer der gespeicherte Wert des
 * Vorgangs. Was der Kunde (oder ein alter Browser-Stand) mitschickt, wird
 * bewusst nicht gelesen.
 */
export function pickupLocationForCustomerSubmit(journey: StoredPickup): StoredPickup {
  const pickupAddress = journey.pickupAddress?.trim() || null;
  return {
    pickupAddress,
    pickupLatitude: pickupAddress ? journey.pickupLatitude : null,
    pickupLongitude: pickupAddress ? journey.pickupLongitude : null,
  };
}

/** Abholort fuer die Reservierung (Vertrag, Kalender); ohne Eintrag kein Abholort. */
export function selfServicePickupSnapshot(journey: StoredPickup): ReservationLocationSnapshot | null {
  const pickup = pickupLocationForCustomerSubmit(journey);
  if (!pickup.pickupAddress) return null;
  return {
    type: "additional",
    name: "Abholort",
    address: pickup.pickupAddress,
    city: null,
    postalCode: null,
    country: "CH",
    latitude: pickup.pickupLatitude === null ? null : Number(pickup.pickupLatitude),
    longitude: pickup.pickupLongitude === null ? null : Number(pickup.pickupLongitude),
  };
}
