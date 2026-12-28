import assert from "node:assert/strict";
import { test } from "node:test";

import { getSelfServiceMileage } from "./self-service-mileage";

const start = new Date("2026-12-22T08:00:00Z");
const end = new Date("2026-12-25T08:00:00Z");

test("Selbstmiete ohne Angabe: Fahrzeugvorgabe wie bisher", () => {
  const km = getSelfServiceMileage({ categoryName: "Kleinwagen", startDate: start, endDate: end, agreedDailyAllowanceKm: null, timezone: "Europe/Zurich" });
  assert.equal(km.dailyMileageAllowanceKm, 100);
  assert.equal(km.includedTotalKm, 300);
  assert.equal(km.unlimited, false);
  assert.equal(km.mileageRatePerKm, "0.30");
});

test("Selbstmiete mit abgemachten Kilometern: Gesamt aus km je Miettag", () => {
  const km = getSelfServiceMileage({ categoryName: "Transporter Mittel", startDate: start, endDate: end, agreedDailyAllowanceKm: 150, timezone: "Europe/Zurich" });
  assert.equal(km.dailyMileageAllowanceKm, 150);
  assert.equal(km.includedTotalKm, 450);
  assert.equal(km.mileageRatePerKm, "0.50");
});

test("Selbstmiete unbegrenzt: kein Gesamt, Satz bleibt nachlesbar", () => {
  const km = getSelfServiceMileage({ categoryName: "Kleinwagen", startDate: start, endDate: end, agreedDailyAllowanceKm: 0, timezone: "Europe/Zurich" });
  assert.equal(km.unlimited, true);
  assert.equal(km.includedTotalKm, null);
  assert.equal(km.mileageRatePerKm, "0.30");
});

test("Selbstmiete ohne Zeitraum: km je Miettag, kein Gesamt", () => {
  const km = getSelfServiceMileage({ categoryName: "Kleinwagen", startDate: null, endDate: null, agreedDailyAllowanceKm: 120 });
  assert.equal(km.dailyMileageAllowanceKm, 120);
  assert.equal(km.includedTotalKm, null);
  assert.equal(km.rentalDays, null);
});
