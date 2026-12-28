import "server-only";

import { wellFormedPngDataUrlBytes } from "@/lib/pdf/png-check";
import {
  ADDITIONAL_INSPECTION_PHOTO_LABEL,
  DEPARTURE_PHOTO_LABELS,
  OPERATING_HOURS_PHOTO_LABEL,
  REQUIRED_INSPECTION_PHOTO_LABELS,
} from "@/lib/reservations/inspection-evidence";

/**
 * Fotos und Unterschrift, die ein Kunde ohne Anmeldung schickt: die Selbstmiete
 * (Abholung und Rueckgabe) und seit elvis.19 die Rueckgabe per Link. Bis elvis.18
 * lagen diese Pruefungen nur in den Selbstmiete-Aktionen.
 */
export type CustomerProtocolPhoto = { caption: string; dataUrl: string };

/** Hoechstens so viele Fotos je Protokoll (Selbstmiete seit elvis.10). */
export const MAX_CUSTOMER_PROTOCOL_PHOTOS = 10;
/** Alle Fotos eines Protokolls zusammen, als JSON gezaehlt (wie die Selbstmiete). */
export const MAX_CUSTOMER_PROTOCOL_PHOTO_BYTES = 18_000_000;
/** Ein einzelnes Foto als Data-URL. */
export const MAX_CUSTOMER_PHOTO_DATA_URL_LENGTH = 4_000_000;

/** Ein Foto: JPEG, PNG oder WebP, als Data-URL, mit passender Signatur der Bytes. */
export function isValidPrivatePhoto(dataUrl: string): boolean {
  const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl);
  if (!match || dataUrl.length > MAX_CUSTOMER_PHOTO_DATA_URL_LENGTH) return false;
  const bytes = Buffer.from(match[2]!, "base64");
  if (bytes.length < 100) return false;
  return match[1]!.toLowerCase() === "png"
    ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    : match[1]!.toLowerCase() === "jpeg"
      ? bytes[0] === 0xff && bytes[1] === 0xd8
      : bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
}

/**
 * Die Pflichtfotos eines Protokolls der Selbstmiete: Betriebsstundenanzeige bei
 * Baggern, die fuenf Ansichten bei der Rueckgabe eines Fahrzeugs, dazu bei der
 * Abholung der Fuehrerausweis. Zubehoer braucht keine.
 */
export function validProtocolPhotos(
  photos: unknown,
  metered: boolean,
  returning: boolean,
  accessory: boolean,
): boolean {
  if (!Array.isArray(photos) || photos.length > MAX_CUSTOMER_PROTOCOL_PHOTOS) return false;
  // Bei der Abholung eines Fahrzeugs gehoert der Fuehrerausweis dazu --
  // dieselbe Pflicht wie im Dashboard seit dem 10.12.2026 und Abschnitt 2
  // der AGB. Im Selbstbedienungsweg steht niemand daneben, der ihn
  // kontrollieren koennte; das Foto ist hier der einzige Beleg.
  const required: readonly string[] = accessory
    ? []
    : metered
      ? [OPERATING_HOURS_PHOTO_LABEL]
      : returning
        ? REQUIRED_INSPECTION_PHOTO_LABELS
        : DEPARTURE_PHOTO_LABELS;
  if (!accessory && !metered && !returning && photos.length !== required.length) return false;
  if (!photos.every((photo) =>
    photo && typeof photo.dataUrl === "string" &&
    (required.includes(photo.caption) || ((metered || accessory) && photo.caption === ADDITIONAL_INSPECTION_PHOTO_LABEL)) &&
    isValidPrivatePhoto(photo.dataUrl)
  )) return false;
  return required.every((label) => photos.some((photo) => photo.caption === label));
}

/** Gesamtgroesse der Fotos, wie die Selbstmiete sie misst (JSON, UTF-8). */
export function customerProtocolPhotoBytes(photos: unknown): number {
  return Buffer.byteLength(JSON.stringify(photos), "utf8");
}

/** Die gezeichnete Unterschrift: ein vollstaendiges PNG, mindestens 100 Bytes, hoechstens 1 MB als Data-URL. */
export function isValidSignaturePng(signature: unknown): signature is string {
  if (typeof signature !== "string" || signature.length > 1_000_000) return false;
  if (!/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.test(signature)) return false;
  const bytes = wellFormedPngDataUrlBytes(signature);
  return Boolean(bytes && bytes.length >= 100 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])));
}
