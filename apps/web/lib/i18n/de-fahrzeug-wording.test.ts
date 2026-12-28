import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// Elvis (elvis.10, Stefan 23.12.2026): «Wir haben keine Ausrüstung. Überall durch Fahrzeug
// ersetzen.» Die deutschen Texte (Dashboard, Kundenseiten, E-Mails, Push, Admin-Mail) sagen
// «Fahrzeug». Andere Sprachen sind nicht Teil dieser Regel.
const FILES = [
  "messages/de.json",
  "messages/emails/de.json",
  "lib/push/notifications.ts",
  "lib/notifications/dispatcher.ts",
];

test("no «Ausrüstung» left in the German texts", () => {
  for (const file of FILES) {
    const text = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
    const hits = text.match(/ausr(ü|ue)st\w*/gi) ?? [];
    assert.deepEqual(hits, [], file);
  }
});

test("the German pick-up push and admin mail say «Fahrzeug abgeholt»", () => {
  const push = readFileSync(new URL("../push/notifications.ts", import.meta.url), "utf8");
  const mail = readFileSync(new URL("../notifications/dispatcher.ts", import.meta.url), "utf8");
  assert.match(push, /reservation_picked_up: "Fahrzeug abgeholt"/);
  assert.match(mail, /Fahrzeug abgeholt fuer #/);
});

// Elvis (elvis.11, Stefan 23.12.2026): auch «Artikel» heisst «Fahrzeug», wo es den gemieteten
// Gegenstand meint (bei Zeilenlisten, die auch Leistungen tragen: «Position»). Behalten nur,
// wo es etwas anderes meint: die Lagerart «Verbrauchsartikel» und der Zubehoer-Hinweis im Shop.
const ARTIKEL_KEEP = new Set([
  "dashboard.products.form.stockKindConsumable",
  "dashboard.products.detail.inventory.consumableBadge",
  "dashboard.whatsNew.announcements.consumable-stock.description",
  "storefront.catalog.consumableOutOfStock",
  "errors.consumableInsufficientStock",
  "errors.partialReturn.notReturnable",
  "storefront.product.booking.requiredHelp",
]);

test("«Artikel» only where it means something else than the rented vehicle", () => {
  for (const file of ["messages/de.json", "messages/emails/de.json", "messages/inspections/de.json"]) {
    const hits: string[] = [];
    const walk = (node: unknown, path: string) => {
      if (typeof node === "string") {
        if (/rtikel/.test(node) && !ARTIKEL_KEEP.has(path)) hits.push(path);
        if (ARTIKEL_KEEP.has(path) && /rtikel/.test(node.replace(/Verbrauchsartikel\w*/g, "")) && path !== "storefront.product.booking.requiredHelp") hits.push(path + " (more than Verbrauchsartikel)");
        return;
      }
      if (node && typeof node === "object") {
        for (const [key, value] of Object.entries(node)) walk(value, path ? `${path}.${key}` : key);
      }
    };
    walk(JSON.parse(readFileSync(new URL(`../../${file}`, import.meta.url), "utf8")), "");
    assert.deepEqual(hits, [], file);
  }
});
