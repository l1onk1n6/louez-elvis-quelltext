/**
 * Elvis (Wunsch GPS-Abholort, Stefan 21.12.2026): eingetippte Schweizer Adresse
 * ueber den SearchServer von geo.admin.ch in Koordinaten umwandeln.
 *
 * Ohne Schluessel; gesendet wird nur die Adresse, keine Kundendaten. Abschaltbar mit
 * GEO_ADMIN_GEOCODING=off; GEO_ADMIN_SEARCH_URL ersetzt die Adresse des Dienstes
 * (Attrappe auf der Testanlage ohne Internet). Schlaegt die Umwandlung fehl, bleibt die
 * Adresse ohne Koordinaten stehen -- der Aufrufer zeigt einen Hinweis.
 *
 * Diese Datei ist ohne "server-only", damit der Test sie direkt laden kann; der Abruf
 * selbst laeuft nur in Server-Aktionen.
 */

export const GEO_ADMIN_SEARCH_URL_DEFAULT = "https://api3.geo.admin.ch/rest/services/api/SearchServer";

export type GeoPoint = { latitude: number; longitude: number };

// Grob um die Schweiz und Liechtenstein; ein Treffer ausserhalb ist kein Abholort.
const SWISS_BOUNDS = { minLat: 45.7, maxLat: 47.9, minLng: 5.8, maxLng: 10.6 };

export function isGeocodingEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const flag = env.GEO_ADMIN_GEOCODING?.trim().toLowerCase();
  return !(flag === "off" || flag === "false" || flag === "0" || flag === "aus");
}

export function geoAdminSearchUrl(address: string, env: Record<string, string | undefined> = process.env): URL | null {
  const query = address.replace(/\s+/g, " ").trim();
  if (query.length < 3) return null;
  const base = env.GEO_ADMIN_SEARCH_URL?.trim() || GEO_ADMIN_SEARCH_URL_DEFAULT;
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  url.searchParams.set("searchText", query.slice(0, 200));
  url.searchParams.set("type", "locations");
  url.searchParams.set("origins", "address");
  url.searchParams.set("limit", "1");
  url.searchParams.set("sr", "4326");
  return url;
}

export function isValidPoint(point: { latitude: unknown; longitude: unknown } | null | undefined): point is GeoPoint {
  if (!point) return false;
  const { latitude, longitude } = point;
  return typeof latitude === "number" && typeof longitude === "number" &&
    Number.isFinite(latitude) && Number.isFinite(longitude) &&
    Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;
}

/** Erster Adresstreffer des SearchServers -> Koordinaten (WGS84), sonst null. */
export function parseGeoAdminResult(body: unknown): GeoPoint | null {
  if (!body || typeof body !== "object") return null;
  const results = (body as { results?: unknown }).results;
  if (!Array.isArray(results) || results.length === 0) return null;
  const attrs = (results[0] as { attrs?: Record<string, unknown> } | null)?.attrs;
  if (!attrs) return null;
  const latitude = Number(attrs.lat);
  const longitude = Number(attrs.lon);
  if (attrs.lat === null || attrs.lat === undefined || attrs.lon === null || attrs.lon === undefined) return null;
  if (!isValidPoint({ latitude, longitude })) return null;
  if (latitude < SWISS_BOUNDS.minLat || latitude > SWISS_BOUNDS.maxLat ||
      longitude < SWISS_BOUNDS.minLng || longitude > SWISS_BOUNDS.maxLng) return null;
  return { latitude, longitude };
}

export async function geocodeSwissAddress(
  address: string,
  options: { env?: Record<string, string | undefined>; fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<GeoPoint | null> {
  const env = options.env ?? process.env;
  if (!isGeocodingEnabled(env)) return null;
  const url = geoAdminSearchUrl(address, env);
  if (!url) return null;
  try {
    const response = await (options.fetchImpl ?? fetch)(url, {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(options.timeoutMs ?? 4000),
      headers: { Accept: "application/json" },
    });
    if (!response.ok) return null;
    return parseGeoAdminResult(await response.json());
  } catch {
    return null;
  }
}
