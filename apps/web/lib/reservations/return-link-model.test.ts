import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { expandInspectionLines } from "./inspection-lines";
import {
  buildReturnForm,
  isReturnLinkTokenShape,
  isReturnLinkUsable,
  returnLinkExpiresAt,
  returnLinkPath,
} from "./return-link-model";

/**
 * Elvis (elvis.19, Stefan 28.12.2026): Rueckgabe durch den Kunden per Link -- die Regeln ohne
 * Datenbank: Ablauf, Gueltigkeit, und welche Angaben das Formular je Position verlangt.
 */

const day = 24 * 60 * 60 * 1000;

describe("Ablauf des Links", () => {
  test("7 Tage nach dem gebuchten Mietende", () => {
    const end = new Date("2027-01-10T09:00:00.000Z");
    const now = new Date("2027-01-08T09:00:00.000Z");
    assert.equal(returnLinkExpiresAt(end, now).toISOString(), "2027-01-17T09:00:00.000Z");
  });
  test("ist das Mietende vorbei, 7 Tage ab Erstellung", () => {
    const end = new Date("2027-01-10T09:00:00.000Z");
    const now = new Date("2027-01-12T15:00:00.000Z");
    assert.equal(returnLinkExpiresAt(end, now).getTime(), now.getTime() + 7 * day);
  });
});

describe("gueltig nur einmal, ungesperrt, unabgelaufen", () => {
  const now = new Date("2027-01-10T09:00:00.000Z");
  const later = new Date(now.getTime() + day);
  test("frisch", () => assert.equal(isReturnLinkUsable({ expiresAt: later, revokedAt: null, usedAt: null }, now), true));
  test("abgelaufen", () => assert.equal(isReturnLinkUsable({ expiresAt: now, revokedAt: null, usedAt: null }, now), false));
  test("zurueckgezogen", () =>
    assert.equal(isReturnLinkUsable({ expiresAt: later, revokedAt: now, usedAt: null }, now), false));
  test("benutzt", () => assert.equal(isReturnLinkUsable({ expiresAt: later, revokedAt: null, usedAt: now }, now), false));
});

describe("Token und Pfad", () => {
  test("Form wie createCustomerIntakeToken (43 Zeichen base64url)", () => {
    assert.equal(isReturnLinkTokenShape("a".repeat(43)), true);
    assert.equal(isReturnLinkTokenShape("a".repeat(39)), false);
    assert.equal(isReturnLinkTokenShape("../" + "a".repeat(43)), false);
    assert.equal(isReturnLinkTokenShape(undefined), false);
  });
  test("Pfad unter dem Laden", () => assert.equal(returnLinkPath("abc_-1"), "/rueckgabe/abc_-1"));
});

describe("Formular je Position", () => {
  const none = new Map();
  test("Personenwagen: Kilometerstand und die fuenf Ansichten", () => {
    const form = buildReturnForm({
      items: [{ id: "item_a", quantity: 1, productName: "Opel Astra", categoryName: "Limousine" }],
      assignedUnitsByItemId: none,
      pickupOdometerKm: 12_000,
      pickupOperatingHoursByLine: none,
    });
    assert.ok(!("refused" in form));
    assert.equal(form.requiresOdometer, true);
    assert.equal(form.pickupOdometerKm, 12_000);
    assert.equal(form.sections.length, 1);
    assert.equal(form.sections[0]!.kind, "vehicle");
    assert.deepEqual(form.sections[0]!.photoLabels, [
      "Fahrzeug von vorne",
      "Beifahrerseite",
      "Heck",
      "Fahrerseite",
      "Tachostand",
    ]);
    assert.equal(form.sections[0]!.allowsAdditionalPhotos, false);
  });
  test("Bagger: Betriebsstunden mit Abholstand, kein Kilometerstand", () => {
    const form = buildReturnForm({
      items: [{ id: "item_b", quantity: 1, productName: "RIPPA R22", categoryName: "RIPPA" }],
      assignedUnitsByItemId: new Map([["item_b", [{ productUnitId: "unit_1", identifier: "R1" }]]]),
      pickupOdometerKm: null,
      pickupOperatingHoursByLine: new Map([["item_b-unit_1", 120.5]]),
    });
    assert.ok(!("refused" in form));
    assert.equal(form.requiresOdometer, false);
    assert.equal(form.sections[0]!.kind, "metered");
    assert.equal(form.sections[0]!.key, "item_b-unit_1");
    assert.equal(form.sections[0]!.title, "RIPPA R22 (R1)");
    assert.equal(form.sections[0]!.pickupOperatingHours, 120.5);
    assert.deepEqual(form.sections[0]!.photoLabels, ["Betriebsstundenanzeige"]);
  });
  test("Zubehoer: keine Pflichtfotos", () => {
    const form = buildReturnForm({
      items: [{ id: "item_c", quantity: 2, productName: "Löffel", categoryName: "RIPPA Zubehör" }],
      assignedUnitsByItemId: none,
      pickupOdometerKm: null,
      pickupOperatingHoursByLine: none,
    });
    assert.ok(!("refused" in form));
    assert.deepEqual(form.sections[0]!.photoLabels, []);
    assert.equal(form.sections[0]!.allowsAdditionalPhotos, true);
  });
  test("ohne Katalogposition: kein Link", () =>
    assert.deepEqual(
      buildReturnForm({ items: [], assignedUnitsByItemId: none, pickupOdometerKm: null, pickupOperatingHoursByLine: none }),
      { refused: "no_inspectable_lines" },
    ));
  test("Bagger mehrfach ohne Einheit: kein Link (wie createInspection)", () =>
    assert.deepEqual(
      buildReturnForm({
        items: [{ id: "item_d", quantity: 2, productName: "RIPPA", categoryName: "RIPPA" }],
        assignedUnitsByItemId: none,
        pickupOdometerKm: null,
        pickupOperatingHoursByLine: none,
      }),
      { refused: "metered_without_unit" },
    ));
});

describe("Zeilen je Einheit (wie der Rueckgabe-Assistent)", () => {
  const item = { id: "item_x", quantity: 3 };
  test("ohne Einheit eine Zeile mit der ganzen Menge", () =>
    assert.deepEqual(
      expandInspectionLines([item], new Map()).map((line) => [line.id, line.quantity, line.productUnitId]),
      [["item_x", 3, null]],
    ));
  test("zwei Einheiten und der Rest", () =>
    assert.deepEqual(
      expandInspectionLines(
        [item],
        new Map([["item_x", [{ productUnitId: "u1", identifier: "A" }, { productUnitId: "u2", identifier: "B" }]]]),
      ).map((line) => [line.id, line.quantity, line.unitIdentifier]),
      [
        ["item_x-u1", 1, "A"],
        ["item_x-u2", 1, "B"],
        ["item_x", 1, null],
      ],
    ));
  test("alle Einheiten zugewiesen: keine Restzeile", () =>
    assert.equal(
      expandInspectionLines(
        [{ id: "i", quantity: 1 }],
        new Map([["i", [{ productUnitId: "u", identifier: "A" }]]]),
      ).length,
      1,
    ));
});
