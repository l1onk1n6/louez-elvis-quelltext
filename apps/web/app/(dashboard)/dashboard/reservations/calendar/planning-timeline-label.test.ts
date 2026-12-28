import assert from "node:assert/strict";
import { test } from "node:test";

import { splitProductLabel } from "./util.planning-timeline-label";

/**
 * Die Telefonfassung der Planungsansicht zeigt Modell und Kennzeichen
 * untereinander. Massgeblich ist das Kennzeichen: fuenf Fahrzeuge der Flotte
 * heissen "Dacia Sandero ...", unterschieden werden sie nur durch das Schild.
 */

test("Kennzeichen am Ende wird abgetrennt", () => {
  assert.deepEqual(splitProductLabel("Dacia Sandero SG463189"), {
    model: "Dacia Sandero",
    identifier: "SG463189",
  });
  assert.deepEqual(splitProductLabel("Skoda Octavia Kombi SG494672"), {
    model: "Skoda Octavia Kombi",
    identifier: "SG494672",
  });
  assert.deepEqual(splitProductLabel("Fiat Ducato SG317921"), {
    model: "Fiat Ducato",
    identifier: "SG317921",
  });
});

test("Schreibweisen mit Trennzeichen", () => {
  assert.deepEqual(splitProductLabel("VW Golf Kombi SG 463226"), {
    model: "VW Golf Kombi",
    identifier: "SG 463226",
  });
  assert.deepEqual(splitProductLabel("KIA Picanto SG-496917"), {
    model: "KIA Picanto",
    identifier: "SG-496917",
  });
});

test("ohne Kennzeichen bleibt der ganze Name das Modell", () => {
  // Anhaenger und Zubehoer tragen kein Schild im Namen.
  assert.deepEqual(splitProductLabel("Autotransportanhänger"), {
    model: "Autotransportanhänger",
    identifier: null,
  });
  assert.deepEqual(splitProductLabel("Dachbox gross"), {
    model: "Dachbox gross",
    identifier: null,
  });
  // Eine Zahl allein ist kein Kennzeichen.
  assert.deepEqual(splitProductLabel("Anhänger 750"), {
    model: "Anhänger 750",
    identifier: null,
  });
});

test("Leerraum am Rand stoert nicht", () => {
  assert.deepEqual(splitProductLabel("  Dacia Lodgy SG448250  "), {
    model: "Dacia Lodgy",
    identifier: "SG448250",
  });
});
