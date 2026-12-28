import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

import { WHATS_NEW_ANNOUNCEMENTS, parseWhatsNewDate } from "./whats-new.constants";

// Nichts sortiert die Liste: die Reihenfolge im Quelltext ist die Reihenfolge
// auf der Seite "Was ist neu". Ein neuer Eintrag am falschen Platz faellt hier auf.
test("announcements are listed newest first", () => {
  const dates = WHATS_NEW_ANNOUNCEMENTS.map((entry) => parseWhatsNewDate(entry.date).getTime());
  dates.forEach((date, index) => {
    if (index > 0) assert.ok(date <= dates[index - 1], WHATS_NEW_ANNOUNCEMENTS[index].id);
  });
  assert.equal(new Set(WHATS_NEW_ANNOUNCEMENTS.map((entry) => entry.id)).size, dates.length);
});

const catalog = (locale: string) =>
  JSON.parse(readFileSync(new URL(`../messages/${locale}.json`, import.meta.url), "utf8")) as {
    dashboard: { whatsNew: { announcements: Record<string, { title?: string; description?: string }> } };
  };

// Elvis' eigene Eintraege: Deutsch ist seine Sprache, Englisch der Rueckfall des
// Langtexts (lib/whats-new.content.ts). Beides muss da sein.
const elvisEntries = WHATS_NEW_ANNOUNCEMENTS.filter((entry) => entry.id.startsWith("elvis-"));

test("Elvis' announcements exist", () => {
  assert.ok(elvisEntries.length >= 7);
});

for (const entry of elvisEntries) {
  test(`${entry.id}: title, description and write-up in de and en`, () => {
    for (const locale of ["de", "en"]) {
      const texts = catalog(locale).dashboard.whatsNew.announcements[entry.id];
      assert.ok(texts?.title?.trim(), `${locale} title`);
      assert.ok(texts?.description?.trim(), `${locale} description`);
      const body = new URL(`../content/whats-new/${entry.id}/${locale}.md`, import.meta.url);
      assert.ok(existsSync(body), `${locale}.md fehlt`);
      assert.ok(readFileSync(body, "utf8").trim().length > 80, `${locale}.md zu kurz`);
    }
    assert.equal(entry.titleKey, `announcements.${entry.id}.title`);
    assert.equal(entry.descriptionKey, `announcements.${entry.id}.description`);
    if (entry.href) assert.ok(entry.href.startsWith("/dashboard/"), entry.href);
  });
}
