import assert from "node:assert/strict";
import { test } from "node:test";

import {
  formatRentalIntakePeriod,
  needsCollisionCheck,
  toRentalIntakeRow,
  type RentalIntakeSource,
} from "./util.rental-intakes";

const base: RentalIntakeSource = {
  id: "q1",
  category: "Transporter",
  productName: null,
  firstName: "Anna",
  lastName: "Muster",
  startDate: new Date("2026-12-22T23:30:00Z"),
  endDate: new Date("2026-12-24T08:00:00Z"),
  intakeSubmittedAt: null,
  submittedContact: null,
};

test("Fahrzeug vor Kategorie, Kategorie vor Ersatztext", () => {
  assert.equal(toRentalIntakeRow({ ...base, productName: "VW Crafter" }).label, "VW Crafter");
  assert.equal(toRentalIntakeRow(base).label, "Transporter");
  assert.equal(toRentalIntakeRow({ ...base, category: null }).label, "Fahrzeug nach Absprache");
});

test("eingereichter Name vor Kundenstamm, Feld fuer Feld; sonst 'Kundendaten noch offen'", () => {
  assert.equal(toRentalIntakeRow(base).customerName, "Anna Muster");
  assert.equal(toRentalIntakeRow({ ...base, submittedContact: { firstName: "Beat" } }).customerName, "Beat Muster");
  assert.equal(
    toRentalIntakeRow({ ...base, firstName: null, lastName: null, submittedContact: null }).customerName,
    "Kundendaten noch offen",
  );
  assert.equal("submittedContact" in toRentalIntakeRow(base), false);
});

test("Zeitraum in Zuercher Zeit (23:30 UTC = naechster Tag)", () => {
  assert.equal(formatRentalIntakePeriod(base.startDate, base.endDate), "23.12.2026 – 24.12.2026");
});

test("Kollision nur mit Fahrzeug, Zeitraum und gemerkten Buchungen nachpruefen", () => {
  const seg = { id: "s", reservationId: "r", productId: "p", collisionReservationIds: ["x"], startDate: base.startDate, endDate: base.endDate };
  assert.equal(needsCollisionCheck(seg), true);
  assert.equal(needsCollisionCheck({ ...seg, collisionReservationIds: [] }), false);
  assert.equal(needsCollisionCheck({ ...seg, collisionReservationIds: null }), false);
  assert.equal(needsCollisionCheck({ ...seg, productId: null }), false);
  assert.equal(needsCollisionCheck({ ...seg, endDate: null }), false);
});

// Elvis (elvis.9): ein Zeitraum der Laenge null ist «nach Absprache», kein Datum.
test("an open period (start = end) reads «nach Absprache»", () => {
  const at = new Date("2026-12-24T01:00:00Z");
  assert.equal(formatRentalIntakePeriod(at, new Date(at)), "Zeitraum nach Absprache");
});
