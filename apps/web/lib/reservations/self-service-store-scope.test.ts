import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { isValidStoreSlugInput, journeyBelongsToStore } from "./self-service-store-scope";

test("Store-Gegenpruefung: nur derselbe Store zaehlt", () => {
  assert.equal(journeyBelongsToStore("store_a", "store_a"), true);
  assert.equal(journeyBelongsToStore("store_a", "store_b"), false);
});

test("Store-Gegenpruefung: unbekanntes Kuerzel (null) gehoert zu keinem Vorgang", () => {
  assert.equal(journeyBelongsToStore("store_a", null), false);
  assert.equal(journeyBelongsToStore("store_a", undefined), false);
  assert.equal(journeyBelongsToStore(null, null), false);
  assert.equal(journeyBelongsToStore("", ""), false);
});

test("Store-Kuerzel: Eingabe wird auf Form geprueft", () => {
  assert.equal(isValidStoreSlugInput("elvis"), true);
  assert.equal(isValidStoreSlugInput(""), false);
  assert.equal(isValidStoreSlugInput("   "), false);
  assert.equal(isValidStoreSlugInput("x".repeat(256)), false);
  assert.equal(isValidStoreSlugInput(42), false);
});

/*
 * Die vier Server-Aktionen laden "use server"-Code mit Datenbank und lassen
 * sich im Test nicht ausfuehren. Geprueft wird darum am Quelltext, dass jede
 * das Kuerzel annimmt UND gegen den Store des Vorgangs haelt. Faellt eine
 * Pruefung weg, wird dieser Test rot.
 */
const actions = readFileSync(
  new URL("../../app/(storefront)/[slug]/stammkundenmiete/[token]/actions.ts", import.meta.url),
  "utf8",
).replace(/\r\n/g, "\n");

/** Rumpf einer exportierten Funktion: vom Kopf bis zum naechsten `export`. */
function body(name: string): string {
  const start = actions.indexOf(`export async function ${name}(`);
  assert.notEqual(start, -1, `${name} nicht gefunden`);
  const next = actions.indexOf("\nexport ", start + 1);
  return actions.slice(start, next === -1 ? undefined : next);
}

for (const name of [
  "submitStammkundenmiete",
  "prepareStammkundenTwintPayment",
  "createStammkundenmieteExtension",
  "submitStammkundenmieteReturn",
]) {
  test(`${name}: nimmt das Store-Kuerzel und prueft es gegen den Vorgang`, () => {
    const code = body(name);
    assert.match(code, new RegExp(`^export async function ${name}\\(storeSlug: string, token: string`));
    assert.match(code, /journeyBelongsToStore\(/);
    assert.match(code, /findStoreIdBySlug\(storeSlug\)/);
  });
}
