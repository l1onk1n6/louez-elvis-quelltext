import assert from "node:assert/strict";
import { test } from "node:test";
import de from "@/messages/de.json";
import en from "@/messages/en.json";
import it from "@/messages/it.json";


import { tiefZusammenfuehren as tief, type Katalog } from "@/i18n/katalog-rueckfall";
const hole = (o: Katalog, pfad: string): unknown =>
  pfad.split(".").reduce<unknown>((a, k) => (a as Katalog)?.[k], o);

test("die Zahlungsauswahl ist auf Italienisch nicht mehr leer", () => {
  const pfad = "storefront.checkout.payment.rentTitle";
  // Positivkontrolle: auf Deutsch gibt es den Schluessel wirklich.
  assert.equal(typeof hole(de as Katalog, pfad), "string");
  // Ohne Rueckfall fehlt er auf Italienisch - sonst prueft dieser Test nichts.
  assert.equal(hole(it as Katalog, pfad), undefined);
  // Mit Rueckfall steht dort der englische Satz.
  const gemischt = tief(en as Katalog, it as Katalog);
  assert.equal(hole(gemischt, pfad), hole(en as Katalog, pfad));
});

test("die Zusammenfuehrung ersetzt keinen vorhandenen Text", () => {
  const gemischt = tief(en as Katalog, it as Katalog);
  const pfad = "storefront.cart.title";
  const eigener = hole(it as Katalog, pfad);
  if (typeof eigener === "string") assert.equal(hole(gemischt, pfad), eigener);
});

test("sie arbeitet tief, nicht flach", () => {
  const unten: Katalog = { a: { x: "1", y: "2" } };
  const oben: Katalog = { a: { x: "9" } };
  assert.deepEqual(tief(unten, oben), { a: { x: "9", y: "2" } });
});
