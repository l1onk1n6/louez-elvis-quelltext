import assert from "node:assert/strict";
import { test } from "node:test";

import { checkReturnOdometer, formatReturnOdometerHint } from "./odometer-rules";

/**
 * Der Fall, aus dem die Regel entstanden ist: Buchung 2026-0009 in der
 * Elvis-Anlage trug Abholung 171 936 km und Rueckgabe 123 465 km -- 48 471 km
 * weniger. Die Abrechnung machte daraus 0 Mehrkilometer, weil
 * `Math.max(0, rueckgabe - abholung)` negativ abschneidet. Gemessen am
 * 11.12.2026: es war der EINZIGE Datensatz mit beiden Tachowerten, also 1 von 1.
 */
const ECHTFALL = { abholung: 171936, rueckgabe: 123465 };

test("Rueckgabe unter dem Abholstand wird abgewiesen (Echtfall 2026-0009)", () => {
  const ergebnis = checkReturnOdometer({
    returnOdometerKm: ECHTFALL.rueckgabe,
    departureOdometerKm: ECHTFALL.abholung,
  });
  assert.equal(ergebnis.valid, false);
  assert.ok(!ergebnis.valid);
  assert.equal(ergebnis.reason, "below_departure");
  // Der Abholstand muss mitkommen, sonst kann der Schalter ihn nicht anzeigen.
  assert.equal(ergebnis.departureOdometerKm, ECHTFALL.abholung);
});

test("ein Kilometer darunter reicht schon (Grenze ist scharf)", () => {
  const ergebnis = checkReturnOdometer({ returnOdometerKm: 99_999, departureOdometerKm: 100_000 });
  assert.equal(ergebnis.valid, false);
});

test("Gleichstand ist erlaubt -- das Fahrzeug stand", () => {
  assert.deepEqual(
    checkReturnOdometer({ returnOdometerKm: 100_000, departureOdometerKm: 100_000 }),
    { valid: true },
  );
});

test("hoeherer Stand ist der Normalfall und kommt durch", () => {
  assert.deepEqual(
    checkReturnOdometer({ returnOdometerKm: 100_250, departureOdometerKm: 100_000 }),
    { valid: true },
  );
  assert.deepEqual(
    checkReturnOdometer({ returnOdometerKm: 100_001, departureOdometerKm: 100_000 }),
    { valid: true },
  );
});

test("ohne Abholstand gibt es nichts zu vergleichen -- die Rueckgabe darf nicht scheitern", () => {
  for (const departureOdometerKm of [null, undefined]) {
    assert.deepEqual(
      checkReturnOdometer({ returnOdometerKm: 123_465, departureOdometerKm }),
      { valid: true },
      `departureOdometerKm=${String(departureOdometerKm)} muss durchkommen`,
    );
  }
});

test("Stand 0 beim Abholen ist ein Wert, nicht ein fehlender Wert", () => {
  // Fiele 0 unter die null-Behandlung, waere ein negativer Rueckgabestand
  // wieder unbemerkt. Darum wird hier ausdruecklich auf 0 geprueft.
  assert.equal(checkReturnOdometer({ returnOdometerKm: -1, departureOdometerKm: 0 }).valid, false);
  assert.equal(checkReturnOdometer({ returnOdometerKm: 0, departureOdometerKm: 0 }).valid, true);
});

test("unbrauchbare Zahlen blockieren die Rueckgabe nicht", () => {
  // NaN/Infinity entstehen aus leeren oder kaputten Eingabefeldern. Die
  // Pflichtpruefung dafuer liegt woanders (Number.isInteger in actions.ts);
  // diese Regel darf daraus keine Abweisung machen.
  for (const kaputt of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.equal(
      checkReturnOdometer({ returnOdometerKm: kaputt, departureOdometerKm: 100_000 }).valid,
      true,
      `returnOdometerKm=${String(kaputt)} darf nicht abweisen`,
    );
    assert.equal(
      checkReturnOdometer({ returnOdometerKm: 100_000, departureOdometerKm: kaputt }).valid,
      true,
      `departureOdometerKm=${String(kaputt)} darf nicht abweisen`,
    );
  }
});

test("die Meldung nennt den Abholstand mit Schweizer Tausendertrennung", () => {
  const text = formatReturnOdometerHint(171_936);
  assert.match(text, /Abholstand/);
  assert.match(text, /km/);
  // de-CH trennt Tausender; die Ziffern muessen in der richtigen Reihenfolge
  // und vollstaendig im Text stehen, egal welches Trennzeichen die Laufzeit waehlt.
  assert.equal(text.replace(/[^0-9]/g, ""), "171936");
});
