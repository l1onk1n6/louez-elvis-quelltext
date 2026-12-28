import { z } from "zod";

/**
 * Partner der Buchungs-API.
 *
 * Bis hierher gab es genau ein gemeinsames Geheimnis
 * (`MARKETPLACE_CATALOG_SECRET`) und damit keine Moeglichkeit, zwei Aufrufer
 * auseinanderzuhalten. Ein Aufrufer darf sich jetzt mit dem Kopf
 * `x-catalog-key-id` benennen; das Geheimnis dieses Partners wird dann
 * nachgeschlagen.
 *
 * Rueckwaertskompatibel: ohne den Kopf gilt unveraendert
 * `MARKETPLACE_CATALOG_SECRET`. Der heutige Aufrufer laeuft ohne jede
 * Aenderung weiter, auch wenn `MARKETPLACE_PARTNER_KEYS` gar nicht gesetzt ist.
 */

/** Ein Eintrag ist entweder nur das Geheimnis oder Geheimnis plus Anzeigename. */
const partnerEntrySchema = z.union([
  z.string().min(16, "partner secret must be at least 16 characters"),
  z.object({
    secret: z.string().min(16, "partner secret must be at least 16 characters"),
    name: z.string().min(1).max(120).optional(),
  }),
]);

export const marketplacePartnerKeysSchema = z.record(
  z
    .string()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z0-9._-]+$/, "partner key id must be alphanumeric, dot, dash or underscore"),
  partnerEntrySchema,
);

export type MarketplacePartnerKeys = z.infer<typeof marketplacePartnerKeysSchema>;

export type MarketplacePartner = {
  /** null fuer den Aufrufer ohne `x-catalog-key-id` (der bisherige). */
  keyId: string | null;
  /** Name fuer `reservations.origin_detail`. */
  name: string;
  secret: string;
};

/** Form des Kopfs `x-catalog-key-id`; dieselbe Zeichenmenge wie die Schluessel. */
const KEY_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

export function readPartnerSecret(
  partners: MarketplacePartnerKeys | undefined,
  keyId: string,
): { secret: string; name: string } | null {
  if (!partners || !Object.hasOwn(partners, keyId)) return null;
  const entry = partners[keyId];
  if (typeof entry === "string") return { secret: entry, name: keyId };
  return { secret: entry.secret, name: entry.name ?? keyId };
}

/**
 * Welcher Partner diesen Aufruf macht, und mit welchem Geheimnis er zu pruefen
 * ist.
 *
 * - Kein `x-catalog-key-id`: der bisherige Aufrufer. Geheimnis und Name bleiben
 *   die konfigurierten Vorgaben -- der heutige Betrieb aendert sich nicht.
 * - Mit `x-catalog-key-id`: der Partner wird nachgeschlagen. Ist er unbekannt
 *   oder die Kennung missgebildet, gibt es keinen Rueckfall auf das
 *   Vorgabegeheimnis; der Aufruf faellt durch (null).
 */
export function resolveMarketplacePartner(params: {
  request: Request;
  defaultSecret: string | undefined;
  defaultName: string;
  partners?: MarketplacePartnerKeys | undefined;
}): MarketplacePartner | null {
  const keyId = params.request.headers.get("x-catalog-key-id")?.trim();

  if (!keyId) {
    if (!params.defaultSecret) return null;
    return { keyId: null, name: params.defaultName, secret: params.defaultSecret };
  }

  if (!KEY_ID_PATTERN.test(keyId)) return null;

  const found = readPartnerSecret(params.partners, keyId);
  if (!found) return null;

  return { keyId, name: found.name, secret: found.secret };
}
