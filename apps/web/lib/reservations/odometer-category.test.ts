import assert from "node:assert/strict";
import { test } from "node:test";

import { requiresOdometerForCategory } from "./mileage";

// Elvis (elvis.4): welche Kategorien der Anlage einen Kilometerstand im Protokoll
// verlangen. Die Namen sind die der Live-Anlage vom 23.12.2026 und die vier
// Anhaenger-Kategorien aus mileage.ts.
test("vehicles with a tacho need a reading, the bus included", () => {
  for (const name of [
    "Bus 9 Sitzer",
    "Kleinwagen",
    "Kombi",
    "Limousine",
    "SUV",
    "Transporter Gross",
    "Transporter Klein",
    "Transporter Mittel",
  ]) {
    assert.equal(requiresOdometerForCategory(name), true, name);
  }
});

test("trailers, services, accessories and unknown categories need none", () => {
  for (const name of [
    "Anhänger 2700",
    "AutoTransport-Anhänger",
    "Kipperanhänger",
    "Kleiner Anhänger",
    "Transport",
    "RIPPA",
    "RIPPA Zubehör",
    "",
    null,
    undefined,
  ]) {
    assert.equal(requiresOdometerForCategory(name), false, String(name));
  }
});
