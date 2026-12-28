import { crc32, inflateSync } from "node:zlib";

/**
 * Elvis (G8a, Befund 22.12.2026): eine gezeichnete Unterschrift wird nur als vollstaendiges PNG
 * angenommen und gerendert. Die Abholung der Selbstmiete pruefte bis dahin nur die acht Kopfbytes;
 * ein PNG mit gueltigem Kopf und kaputtem Rest liess react-pdf beim Vertrag minutenlang rechnen
 * (100 % CPU, die ganze Instanz stand). Geprueft werden Aufbau, Pruefsummen, Masse und dass sich
 * die Bilddaten in der erwarteten Groesse entpacken lassen.
 */

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
/** Groesste Seitenlaenge einer Unterschrift (das Zeichenfeld liefert wenige hundert Pixel). */
export const MAX_SIGNATURE_PNG_SIDE = 4096;
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const BIT_DEPTHS: Record<number, number[]> = {
  0: [1, 2, 4, 8, 16],
  2: [8, 16],
  3: [1, 2, 4, 8],
  4: [8, 16],
  6: [8, 16],
};

export function isWellFormedPng(bytes: Buffer): boolean {
  if (bytes.length < PNG_SIGNATURE.length + 12 + 13 + 12 + 12) return false;
  if (!bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return false;
  let offset = 8;
  let width = 0;
  let height = 0;
  let rawBytesPerRow = 0;
  let interlaced = false;
  const idat: Buffer[] = [];
  let first = true;
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const end = offset + 12 + length;
    if (length > bytes.length || end > bytes.length) return false;
    const typeAndData = bytes.subarray(offset + 4, offset + 8 + length);
    if (crc32(typeAndData) !== bytes.readUInt32BE(offset + 8 + length)) return false;
    const type = typeAndData.subarray(0, 4).toString("latin1");
    const data = typeAndData.subarray(4);
    if (first) {
      if (type !== "IHDR" || length !== 13) return false;
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      const bitDepth = data[8]!;
      const colorType = data[9]!;
      if (width < 1 || height < 1 || width > MAX_SIGNATURE_PNG_SIDE || height > MAX_SIGNATURE_PNG_SIDE) return false;
      if (!BIT_DEPTHS[colorType]?.includes(bitDepth)) return false;
      if (data[10] !== 0 || data[11] !== 0 || data[12]! > 1) return false;
      interlaced = data[12] === 1;
      rawBytesPerRow = 1 + Math.ceil((width * CHANNELS[colorType]! * bitDepth) / 8);
      first = false;
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      if (end !== bytes.length || idat.length === 0) return false;
      // Entpackt hoechstens so viel, wie das Bild nach IHDR haben kann (Zeilensieb + Pixel;
      // Zeilensprung braucht pro Teilbild hoechstens eine Zeile mehr).
      const expected = rawBytesPerRow * height + (interlaced ? 7 * (height + rawBytesPerRow) : 0);
      try {
        const raw = inflateSync(Buffer.concat(idat), { maxOutputLength: expected + 1 });
        return interlaced ? raw.length <= expected && raw.length > 0 : raw.length === expected;
      } catch {
        return false;
      }
    }
    offset = end;
  }
  return false;
}

const PNG_DATA_URL = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/;

/** Die Bytes einer PNG-Daten-URL, oder null, wenn sie kein vollstaendiges PNG enthaelt. */
export function wellFormedPngDataUrlBytes(dataUrl: string | null | undefined): Buffer | null {
  const match = PNG_DATA_URL.exec(dataUrl ?? "");
  if (!match) return null;
  const bytes = Buffer.from(match[1]!, "base64");
  return isWellFormedPng(bytes) ? bytes : null;
}

/** Fuer den Vertrag: die Daten-URL, wenn sie ein vollstaendiges PNG ist, sonst null (nicht rendern). */
export function renderablePngDataUrl(dataUrl: string | null | undefined): string | null {
  return dataUrl && wellFormedPngDataUrlBytes(dataUrl) ? dataUrl : null;
}
