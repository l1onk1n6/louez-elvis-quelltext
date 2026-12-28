import assert from "node:assert/strict";
import { test } from "node:test";

import { resolveStaffPickupLocation } from "../reservations/self-service-pickup-location";
import { geoAdminSearchUrl, geocodeSwissAddress, isGeocodingEnabled, parseGeoAdminResult } from "./geo-admin";

const treffer = { results: [{ attrs: { origin: "address", label: "Bahnhofstrasse 1 <b>3011 Bern</b>", lat: 46.9483, lon: 7.4396 } }] };

test("geo.admin.ch: Anfrage enthaelt nur die Adresse, Dienst ohne Schluessel", () => {
  const url = geoAdminSearchUrl("  Bahnhofstrasse 1,   3011 Bern ", {});
  assert.ok(url);
  assert.equal(url.origin + url.pathname, "https://api3.geo.admin.ch/rest/services/api/SearchServer");
  assert.equal(url.searchParams.get("searchText"), "Bahnhofstrasse 1, 3011 Bern");
  assert.equal(url.searchParams.get("origins"), "address");
  assert.equal(url.searchParams.get("type"), "locations");
  assert.deepEqual([...url.searchParams.keys()].sort(), ["limit", "origins", "searchText", "sr", "type"]);
  assert.equal(geoAdminSearchUrl("ab", {}), null);
  assert.equal(geoAdminSearchUrl("Bahnhofstrasse 1", { GEO_ADMIN_SEARCH_URL: "file:///etc/passwd" }), null);
  assert.equal(geoAdminSearchUrl("Bahnhofstrasse 1", { GEO_ADMIN_SEARCH_URL: "http://attrappe:8080/s" })?.host, "attrappe:8080");
});

test("geo.admin.ch: erster Treffer -> Koordinaten, sonst null", () => {
  assert.deepEqual(parseGeoAdminResult(treffer), { latitude: 46.9483, longitude: 7.4396 });
  assert.equal(parseGeoAdminResult({ results: [] }), null);
  assert.equal(parseGeoAdminResult({}), null);
  assert.equal(parseGeoAdminResult("kaputt"), null);
  assert.equal(parseGeoAdminResult({ results: [{ attrs: { lat: null, lon: null } }] }), null);
  // Treffer ausserhalb der Schweiz ist kein Abholort
  assert.equal(parseGeoAdminResult({ results: [{ attrs: { lat: 48.8566, lon: 2.3522 } }] }), null);
});

test("geo.admin.ch: abschaltbar und Fehler -> null statt Ausnahme", async () => {
  assert.equal(isGeocodingEnabled({ GEO_ADMIN_GEOCODING: "off" }), false);
  assert.equal(isGeocodingEnabled({}), true);
  let aufrufe = 0;
  const fetchOk = (async () => { aufrufe++; return new Response(JSON.stringify(treffer), { status: 200 }); }) as typeof fetch;
  assert.equal(await geocodeSwissAddress("Bahnhofstrasse 1, Bern", { env: { GEO_ADMIN_GEOCODING: "off" }, fetchImpl: fetchOk }), null);
  assert.equal(aufrufe, 0);
  assert.deepEqual(await geocodeSwissAddress("Bahnhofstrasse 1, Bern", { env: {}, fetchImpl: fetchOk }), { latitude: 46.9483, longitude: 7.4396 });
  const fetchKaputt = (async () => { throw new Error("offline"); }) as typeof fetch;
  assert.equal(await geocodeSwissAddress("Bahnhofstrasse 1, Bern", { env: {}, fetchImpl: fetchKaputt }), null);
  const fetch500 = (async () => new Response("x", { status: 500 })) as typeof fetch;
  assert.equal(await geocodeSwissAddress("Bahnhofstrasse 1, Bern", { env: {}, fetchImpl: fetch500 }), null);
});

test("Abholort: GPS vor Umwandlung, Fehlschlag laesst Adresse ohne Punkt", async () => {
  const nie = async () => { throw new Error("darf nicht aufgerufen werden"); };
  assert.deepEqual(await resolveStaffPickupLocation(null, { latitude: 47, longitude: 8 }, nie),
    { pickupLatitude: null, pickupLongitude: null, geocode: "none" });
  assert.deepEqual(await resolveStaffPickupLocation("Hof", { latitude: 47.123456789, longitude: 8.5 }, nie),
    { pickupLatitude: "47.1234568", pickupLongitude: "8.5000000", geocode: "gps" });
  assert.deepEqual(await resolveStaffPickupLocation("Bahnhofstrasse 1, Bern", null, async () => ({ latitude: 46.9483, longitude: 7.4396 })),
    { pickupLatitude: "46.9483000", pickupLongitude: "7.4396000", geocode: "geocoded" });
  assert.deepEqual(await resolveStaffPickupLocation("Bahnhofstrasse 1, Bern", { latitude: "47", longitude: 8 }, async () => null),
    { pickupLatitude: null, pickupLongitude: null, geocode: "failed" });
  assert.deepEqual(await resolveStaffPickupLocation("Bahnhofstrasse 1, Bern", undefined, async () => { throw new Error("x"); }),
    { pickupLatitude: null, pickupLongitude: null, geocode: "failed" });
});
