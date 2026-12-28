import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  INSPECTION_PHOTO_PURGE_BATCH,
  inspectionPhotoCutoff,
  isInspectionPhotoExpired,
  purgeExpiredInspectionPhotosWith,
  type ExpiredInspectionPhoto,
} from "./photo-retention-core";

/** Feste Uhrzeit -- nie `new Date()`, sonst prueft der Test den Kalender mit. */
const NOW = new Date("2026-12-18T04:50:00.000Z");
const DAY = 24 * 60 * 60 * 1000;

test("Grenze: genau 730 Tage zurueck", () => {
  assert.equal(inspectionPhotoCutoff(NOW).toISOString(), "2024-12-18T04:50:00.000Z");
});

test("Faellig ist erst, was AELTER als 730 Tage ist", () => {
  const cutoff = inspectionPhotoCutoff(NOW).getTime();
  assert.equal(isInspectionPhotoExpired(new Date(cutoff - 1), NOW), true);
  assert.equal(isInspectionPhotoExpired(new Date(cutoff), NOW), false);
  assert.equal(isInspectionPhotoExpired(new Date(NOW.getTime() - 729 * DAY), NOW), false);
  assert.equal(isInspectionPhotoExpired(new Date(NOW.getTime() - 731 * DAY), NOW), true);
});

type Row = ExpiredInspectionPhoto & { createdAt: Date };

/** Kleine Tabelle samt Speicher; die Abfragen filtern wie die echte Verdrahtung (createdAt < cutoff). */
function fakeStore(rows: Row[], failingKeys: string[] = []) {
  const table = new Map(rows.map((row) => [row.id, row]));
  const objects = new Set(rows.flatMap((row) => [row.photoKey, row.thumbnailKey].filter(Boolean) as string[]));
  const order: string[] = [];
  const expired = (cutoff: Date) =>
    [...table.values()].filter((row) => row.createdAt.getTime() < cutoff.getTime())
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  return {
    table,
    objects,
    order,
    deps: {
      countExpired: async (cutoff: Date) => expired(cutoff).length,
      findExpired: async (cutoff: Date, limit: number) => expired(cutoff).slice(0, limit),
      deleteObject: async (key: string) => {
        if (failingKeys.includes(key)) throw new Error("Speicher nicht erreichbar");
        objects.delete(key); // fehlendes Objekt gilt als geloescht
        order.push("objekt:" + key);
      },
      deleteRow: async (id: string) => {
        table.delete(id);
        order.push("zeile:" + id);
      },
    },
  };
}

const alt = (id: string, daysAgo: number, thumb = true): Row => ({
  id,
  photoKey: `store/inspections/${id}.jpg`,
  thumbnailKey: thumb ? `store/inspections/${id}-thumb.jpg` : null,
  createdAt: new Date(NOW.getTime() - daysAgo * DAY),
});

test("Lauf: alte Fotos samt Vorschaubild weg, junge bleiben, Zahlen stimmen", async () => {
  const store = fakeStore([alt("a", 800), alt("b", 731, false), alt("c", 730), alt("d", 10)]);
  const result = await purgeExpiredInspectionPhotosWith(NOW, store.deps);
  assert.deepEqual(result, { due: 2, deleted: 2, errors: 0 });
  assert.deepEqual([...store.table.keys()].sort(), ["c", "d"]);
  assert.equal(store.objects.has("store/inspections/a.jpg"), false);
  assert.equal(store.objects.has("store/inspections/a-thumb.jpg"), false);
  assert.equal(store.objects.has("store/inspections/b.jpg"), false);
  assert.equal(store.objects.has("store/inspections/c.jpg"), true);
  assert.equal(store.objects.has("store/inspections/d-thumb.jpg"), true);
});

test("Lauf: erst die Objekte, dann die Zeile", async () => {
  const store = fakeStore([alt("a", 800)]);
  await purgeExpiredInspectionPhotosWith(NOW, store.deps);
  assert.deepEqual(store.order, [
    "objekt:store/inspections/a.jpg",
    "objekt:store/inspections/a-thumb.jpg",
    "zeile:a",
  ]);
});

test("Lauf: scheitert das Objekt, bleibt die Zeile fuer den naechsten Lauf", async () => {
  const errors: string[] = [];
  const store = fakeStore([alt("a", 800), alt("b", 900)], ["store/inspections/a-thumb.jpg"]);
  const result = await purgeExpiredInspectionPhotosWith(NOW, { ...store.deps, onError: (id) => errors.push(id) });
  assert.deepEqual(result, { due: 2, deleted: 1, errors: 1 });
  assert.equal(store.table.has("a"), true);
  assert.equal(store.table.has("b"), false);
  assert.deepEqual(errors, ["a"]);
});

test("Lauf: nichts faellig -> nichts angefasst", async () => {
  const store = fakeStore([alt("d", 10)]);
  assert.deepEqual(await purgeExpiredInspectionPhotosWith(NOW, store.deps), { due: 0, deleted: 0, errors: 0 });
  assert.deepEqual(store.order, []);
});

test("Lauf: hoechstens eine Charge je Lauf, faellig zaehlt alle", async () => {
  const rows = Array.from({ length: INSPECTION_PHOTO_PURGE_BATCH + 3 }, (_, i) => alt("p" + i, 800 + i, false));
  const store = fakeStore(rows);
  const result = await purgeExpiredInspectionPhotosWith(NOW, store.deps);
  assert.deepEqual(result, { due: INSPECTION_PHOTO_PURGE_BATCH + 3, deleted: INSPECTION_PHOTO_PURGE_BATCH, errors: 0 });
  assert.equal(store.table.size, 3);
});

/*
 * Die Cron-Route laedt Datenbank und Speicher und laeuft im Test nicht.
 * Geprueft wird am Quelltext, dass der Schritt einmal taeglich um 04:50
 * aufgerufen wird -- ohne Aufrufer waere die Aufbewahrung nur geschrieben.
 */
test("Cron: Protokollfotos taeglich um 04:50", () => {
  const route = readFileSync(new URL("../../app/api/cron/route.ts", import.meta.url), "utf8");
  assert.match(
    route,
    /if \(hour === 4 && minute === 50\) \{\s*tasks\.push\("inspection-photo-cleanup"\);\s*const photoRetention = await purgeExpiredInspectionPhotos\(now\);/,
  );
  assert.doesNotMatch(route, /purged 30 days/);
});
