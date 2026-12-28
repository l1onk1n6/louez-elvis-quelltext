import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import {
  normalizeStaffPickupAddress,
  pickupLocationForCustomerSubmit,
  selfServicePickupSnapshot,
} from "./self-service-pickup";

const leer = { pickupAddress: null, pickupLatitude: null, pickupLongitude: null };
const mitOrt = { pickupAddress: "Industriestrasse 5, 8604 Volketswil", pickupLatitude: null, pickupLongitude: null };

test("Abholort Personal: leer = keiner, Text wird getrimmt, zu lang abgelehnt", () => {
  assert.deepEqual(normalizeStaffPickupAddress(undefined), { ok: true, value: null });
  assert.deepEqual(normalizeStaffPickupAddress(null), { ok: true, value: null });
  assert.deepEqual(normalizeStaffPickupAddress("   "), { ok: true, value: null });
  assert.deepEqual(normalizeStaffPickupAddress("  Hof Muster, 8000 Zürich "), { ok: true, value: "Hof Muster, 8000 Zürich" });
  assert.deepEqual(normalizeStaffPickupAddress("x".repeat(500)), { ok: true, value: "x".repeat(500) });
  assert.deepEqual(normalizeStaffPickupAddress("x".repeat(501)), { ok: false });
  assert.deepEqual(normalizeStaffPickupAddress(42), { ok: false });
});

test("Gutfall: eingetragener Abholort geht unveraendert in Vorgang und Reservierung", () => {
  assert.deepEqual(pickupLocationForCustomerSubmit(mitOrt), mitOrt);
  const snapshot = selfServicePickupSnapshot(mitOrt);
  assert.equal(snapshot?.name, "Abholort");
  assert.equal(snapshot?.address, "Industriestrasse 5, 8604 Volketswil");
});

test("Ohne Abholort: kein Snapshot, also keine leere Abholort-Zeile im Vertrag", () => {
  assert.deepEqual(pickupLocationForCustomerSubmit(leer), leer);
  assert.equal(selfServicePickupSnapshot(leer), null);
  assert.equal(selfServicePickupSnapshot({ ...leer, pickupAddress: "  " }), null);
  // Alte Koordinaten ohne Adresse zaehlen nicht als Abholort.
  assert.equal(selfServicePickupSnapshot({ pickupAddress: null, pickupLatitude: "47.1", pickupLongitude: "8.5" }), null);
});

test("Schlechtfall: Kunde schickt einen Abholort -- der Server liest ihn nicht", () => {
  // Die Funktion kennt keinen Kundenwert; zusaetzliche Felder aendern nichts.
  const kunde = { ...leer, pickupAddress: null } as typeof leer & Record<string, unknown>;
  Object.assign(kunde, { customerPickupAddress: "Kundenwunsch 1" });
  assert.equal(pickupLocationForCustomerSubmit(kunde).pickupAddress, null);
  assert.equal(pickupLocationForCustomerSubmit(mitOrt).pickupAddress, mitOrt.pickupAddress);

  // Und die Server-Aktion der Kundenseite liest die Kundenfelder nirgends.
  const aktion = readFileSync(join(process.cwd(), "app/(storefront)/[slug]/stammkundenmiete/[token]/actions.ts"), "utf8");
  for (const feld of ["input.pickupAddress", "input.pickupLatitude", "input.pickupLongitude"]) {
    assert.equal(aktion.includes(feld), false, `${feld} darf nicht gelesen werden`);
  }
  assert.equal(aktion.includes("Bitte geben Sie den Abholort vollständig an."), false);
});

test("Kundenseite: kein Eingabefeld und kein Standort-Knopf fuer den Abholort mehr", () => {
  const formular = readFileSync(join(process.cwd(), "app/(storefront)/[slug]/stammkundenmiete/[token]/customer-form.tsx"), "utf8");
  for (const text of ["Aktuellen Standort übernehmen", "Abholadresse", "Bitte geben Sie den Abholort an.", "pickupAddress:"]) {
    assert.equal(formular.includes(text), false, text);
  }
  assert.equal(formular.includes("<PickupAddressNotice address={pickupAddressInfo}/>"), true);
});
