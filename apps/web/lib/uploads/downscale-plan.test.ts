import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CONVERT_ABOVE_BYTES,
  MAX_EDGE_PX,
  THUMBNAIL_EDGE_PX,
  fitWithinEdge,
  planDownscale,
  toWebpFileName,
  toFileNameForType,
  ZIELFORMATE,
} from "./downscale-plan";

/**
 * Die echten Masse vom 11.12.2026: Elvis' Protokollfotos sind PNG mit 4.8 bis
 * 5.6 MB, die vom Browser kodierten Bilder desselben Motivs 173 KB.
 */
const ELVIS_PNG = { mimeType: "image/png", sizeBytes: 5_600_000, width: 4032, height: 3024 };
const BROWSER_WEBP = { mimeType: "image/webp", sizeBytes: 177_000, width: 1280, height: 960 };

test("ein 5.6-MB-Foto vom Telefon wird umgewandelt und auf 1600 Pixel begrenzt", () => {
  const plan = planDownscale(ELVIS_PNG);
  assert.equal(plan.convert, true);
  if (!plan.convert) return;
  assert.equal(Math.max(plan.width, plan.height), MAX_EDGE_PX);
  assert.equal(plan.width, 1600);
  assert.equal(plan.height, 1200, "4:3 bleibt 4:3");
  assert.equal(Math.max(plan.thumbnailWidth, plan.thumbnailHeight), THUMBNAIL_EDGE_PX);
  assert.equal(plan.mimeType, "image/webp");
});

test("ein schon kleines Bild bleibt unangetastet", () => {
  const plan = planDownscale({ ...BROWSER_WEBP, sizeBytes: 150_000, width: 1200, height: 900 });
  assert.deepEqual(plan, { convert: false, reason: "small-enough" });
});

test("klein in den Massen, aber schwer: wird trotzdem umgewandelt", () => {
  // Genau der Fall der 173-KB-Grenze: ein 1280x960-PNG kann 2 MB haben.
  const plan = planDownscale({ mimeType: "image/png", sizeBytes: 2_000_000, width: 1280, height: 960 });
  assert.equal(plan.convert, true);
  if (!plan.convert) return;
  assert.equal(plan.width, 1280, "nicht vergroessern, nur neu kodieren");
  assert.equal(plan.height, 960);
});

test("gross in den Massen, aber leicht: wird trotzdem verkleinert", () => {
  const plan = planDownscale({ mimeType: "image/jpeg", sizeBytes: 90_000, width: 4000, height: 3000 });
  assert.equal(plan.convert, true);
});

test("die Grenze ist scharf", () => {
  const knappDarunter = planDownscale({
    mimeType: "image/png",
    sizeBytes: CONVERT_ABOVE_BYTES,
    width: 800,
    height: 600,
  });
  assert.equal(knappDarunter.convert, false);
  const knappDarueber = planDownscale({
    mimeType: "image/png",
    sizeBytes: CONVERT_ABOVE_BYTES + 1,
    width: 800,
    height: 600,
  });
  assert.equal(knappDarueber.convert, true);
});

test("was der Browser nicht zeichnen kann, geht unveraendert durch", () => {
  assert.deepEqual(
    planDownscale({ mimeType: "image/heic", sizeBytes: 4_000_000, width: 4032, height: 3024 }),
    { convert: false, reason: "unsupported-format" },
  );
  assert.deepEqual(
    planDownscale({ mimeType: "application/pdf", sizeBytes: 4_000_000, width: 0, height: 0 }),
    { convert: false, reason: "not-an-image" },
  );
});

test("Hochformat wird genauso begrenzt wie Querformat", () => {
  const plan = planDownscale({ mimeType: "image/jpeg", sizeBytes: 5_000_000, width: 3024, height: 4032 });
  assert.equal(plan.convert, true);
  if (!plan.convert) return;
  assert.equal(plan.height, 1600);
  assert.equal(plan.width, 1200);
});

test("fitWithinEdge vergroessert nie und faellt nie auf null", () => {
  assert.deepEqual(fitWithinEdge(800, 600, 1600), { width: 800, height: 600 });
  assert.deepEqual(fitWithinEdge(1600, 1200, 1600), { width: 1600, height: 1200 });
  // Extremes Panorama: die kurze Kante darf nicht auf 0 gerundet werden.
  const schmal = fitWithinEdge(10000, 3, 1600);
  assert.equal(schmal.width, 1600);
  assert.ok(schmal.height >= 1, "mindestens ein Pixel, sonst leeres Canvas");
  // Unbrauchbare Masse ergeben 0 und damit kein Canvas.
  assert.deepEqual(fitWithinEdge(0, 0, 1600), { width: 0, height: 0 });
  assert.deepEqual(fitWithinEdge(Number.NaN, 100, 1600), { width: 0, height: 0 });
});

test("der Dateiname bekommt die webp-Endung, auch ohne alte Endung", () => {
  assert.equal(toWebpFileName("IMG_4711.PNG"), "IMG_4711.webp");
  assert.equal(toWebpFileName("tachostand.jpeg"), "tachostand.webp");
  assert.equal(toWebpFileName("ohne-endung"), "ohne-endung.webp");
  assert.equal(toWebpFileName("   "), "bild.webp");
});

test("die Endung folgt dem tatsaechlichen Inhalt, nicht dem Wunsch", () => {
  assert.equal(toFileNameForType("foto.HEIC", "image/webp"), "foto.webp");
  assert.equal(toFileNameForType("foto.HEIC", "image/jpeg"), "foto.jpg");
  // Unbekanntes bleibt png -- so hat es der Hochladeweg immer gehalten.
  assert.equal(toFileNameForType("foto.heic", "image/avif"), "foto.png");
  // Ein Name, der nur aus einer Endung besteht, darf nicht leer werden.
  assert.equal(toFileNameForType(".webp", "image/jpeg"), "bild.jpg");
});

test("JPEG steht als zweite Stufe hinter webp", () => {
  // Die Reihenfolge ist der ganze Sinn: ein Browser ohne webp soll JPEG
  // bekommen und nicht auf PNG zurueckfallen (gemessen am 12.12.2026:
  // 1600x2133 als PNG = 5,8 MB).
  assert.deepEqual([...ZIELFORMATE], ["image/webp", "image/jpeg"]);
});
