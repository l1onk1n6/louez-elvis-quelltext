import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// Elvis (elvis.12, Stefan 23.12.2026): keine englischen Texte in der deutschen Oberflaeche
// (Ausloeser: «Add rate» im Produktformular). Ein deutscher Wert, der wortgleich mit dem
// englischen ist, darf nur ein Name, Fachbegriff oder Beispiel sein (Status, Team, TWINT,
// SIREN, Codice fiscale, <meta …>), kein englischer Satz.
const read = (file: string) => JSON.parse(readFileSync(new URL(`../../${file}`, import.meta.url), "utf8"));
const flat = (o: Record<string, unknown>, p = "", r: Record<string, string> = {}) => {
  for (const [k, v] of Object.entries(o)) {
    const q = p ? `${p}.${k}` : k;
    if (v && typeof v === "object") flat(v as Record<string, unknown>, q, r);
    else if (typeof v === "string") r[q] = v;
  }
  return r;
};

const ENGLISH = /\b(the|and|your|you|add|rates?|reduction|computed|additional|configured|define|base|opening|hours|closed|about|powered|learn|browse|notice|delivery|pickup|deposit|settled|picked|pay as you go|planning|timeline|testimonials|limits|early access|analytics|breadcrumb|minutes?|exceptional|closures|how it works|book|instant|included|available|choice|free|trip|catalog|terms)\b/i;

export const englishInGerman = (de: Record<string, string>, en: Record<string, string>) =>
  Object.keys(de).filter((k) => de[k] === en[k] && ENGLISH.test(de[k].replace(/\{[^{}]*\}/g, " ")));

test("no English sentence left in the German catalog", () => {
  assert.deepEqual(englishInGerman(flat(read("messages/de.json")), flat(read("messages/en.json"))), []);
});

test("the pricing ladder of the product form is German", () => {
  const de = read("messages/de.json").dashboard.products.form;
  assert.equal(de.addRate, "Preisstufe hinzufügen");
  assert.equal(de.baseRate, "Grundpreis");
  assert.equal(de.additionalRates, "Weitere Preisstufen");
});

test("the detector itself sees an English sentence (Gegenprobe)", () => {
  const en = { a: "Add rate", b: "Opening hours", c: "Status", d: "TWINT", e: "Codice fiscale" };
  assert.deepEqual(englishInGerman({ ...en }, en), ["a", "b"]);
});
