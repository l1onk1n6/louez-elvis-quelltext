import assert from "node:assert/strict";
import { test } from "node:test";
import { crc32, deflateSync } from "node:zlib";
import { isWellFormedPng, renderablePngDataUrl, wellFormedPngDataUrlBytes } from "./png-check";

const chunk = (type: string, data: Buffer) => {
  const typeAndData = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  typeAndData.copy(out, 4);
  out.writeUInt32BE(crc32(typeAndData), 8 + data.length);
  return out;
};
const makePng = (width: number, height: number, raw?: Buffer) => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // Bittiefe
  ihdr[9] = 6; // RGBA
  const pixels = raw ?? Buffer.alloc(height * (1 + width * 4), 0);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
};
const dataUrl = (bytes: Buffer) => `data:image/png;base64,${bytes.toString("base64")}`;

test("vollstaendiges PNG (wie aus dem Zeichenfeld) wird angenommen", () => {
  const png = makePng(300, 100);
  assert.equal(isWellFormedPng(png), true);
  assert.deepEqual(wellFormedPngDataUrlBytes(dataUrl(png)), png);
  assert.equal(renderablePngDataUrl(dataUrl(png)), dataUrl(png));
});

test("PNG-Kopf mit Zufallsbytes (Befund G8a) wird abgelehnt", () => {
  for (let i = 0; i < 50; i++) {
    const bytes = Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      Buffer.from(Array.from({ length: 400 }, () => Math.floor(Math.random() * 256))),
    ]);
    assert.equal(isWellFormedPng(bytes), false);
    assert.equal(renderablePngDataUrl(dataUrl(bytes)), null);
  }
});

test("falsche Pruefsumme, abgeschnittene Datei, Restbytes und fehlendes IEND werden abgelehnt", () => {
  const png = makePng(20, 10);
  const badCrc = Buffer.from(png);
  badCrc[8 + 8 + 13] ^= 0xff;
  assert.equal(isWellFormedPng(badCrc), false);
  assert.equal(isWellFormedPng(png.subarray(0, png.length - 5)), false);
  assert.equal(isWellFormedPng(Buffer.concat([png, Buffer.from([0])])), false);
  assert.equal(isWellFormedPng(png.subarray(0, png.length - 12)), false);
});

test("uebergrosse Masse und Bilddaten in falscher Groesse werden abgelehnt", () => {
  assert.equal(isWellFormedPng(makePng(5000, 10, Buffer.alloc(10 * (1 + 5000 * 4)))), false);
  assert.equal(isWellFormedPng(makePng(20, 10, Buffer.alloc(10))), false);
  assert.equal(isWellFormedPng(makePng(20, 10, Buffer.alloc(10 * (1 + 20 * 4) * 50))), false);
});

test("keine PNG-Daten-URL -> null", () => {
  assert.equal(wellFormedPngDataUrlBytes("data:image/jpeg;base64,AAAA"), null);
  assert.equal(wellFormedPngDataUrlBytes(""), null);
  assert.equal(renderablePngDataUrl(null), null);
});
