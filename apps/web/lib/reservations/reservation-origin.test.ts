import assert from "node:assert/strict";
import { test } from "node:test";

import {
  RESERVATION_ORIGINS,
  resolveBookingApiOrigin,
  WEBSITE_PARTNER_KEY_ID,
  clampOriginDetail,
  formatReservationOriginBadge,
  ORIGIN_DETAIL_MAX_LENGTH,
  resolveReservationOriginBadge,
} from "./reservation-origin";

/**
 * Die Beschriftungen, wie sie in apps/web/messages/de.json stehen. Der Test
 * prueft die Abbildung Herkunft -> Beschriftung, darum steht die deutsche
 * Fassung hier als Uebersetzer.
 */
const de: Record<string, string> = {
  originWebsite: "Webseite",
  originTeam: "Team",
  originApi: "Partner",
  sourceMarketplace: "Marktplatz",
};

const translate = (key: string): string => {
  const value = de[key];
  // Ein fehlender Schluessel waere ein leeres Abzeichen -- das soll auffallen.
  if (value === undefined) throw new Error(`Beschriftung fehlt: ${key}`);
  return value;
};

/** Abzeichentext einer Zeile, oder null wenn es kein Abzeichen gibt. */
const badgeText = (reservation: {
  origin?: string | null;
  originDetail?: string | null;
  source?: string | null;
}): string | null => {
  const badge = resolveReservationOriginBadge(reservation);
  return badge === null ? null : formatReservationOriginBadge(badge, translate);
};

test("Herkunft Webseite zeigt die Beschriftung, nicht den Verkaufskanal", () => {
  assert.equal(badgeText({ origin: "website", source: "online" }), "Webseite");
  // Der Kanal samt Referrer ist zu lang fuer ein Abzeichen und bleibt draussen.
  assert.equal(
    badgeText({
      origin: "website",
      originDetail: "Kanal: marketplace | Referrer: example.test",
      source: "online",
    }),
    "Webseite",
  );
});

test("Herkunft Webseite haelt das Detail im Titel bereit", () => {
  const badge = resolveReservationOriginBadge({
    origin: "website",
    originDetail: "Kanal: marketplace",
    source: "online",
  });
  assert.equal(badge?.title, "Kanal: marketplace");
  assert.equal(badge?.detail, null);
});

test("Herkunft Team zeigt den angemeldeten Benutzer: Stefans Wunschform", () => {
  assert.equal(
    badgeText({ origin: "team", originDetail: "Anna Muster", source: "manual" }),
    "Team - Anna Muster",
  );
});

test("Herkunft Team ohne Benutzer zeigt nur Team", () => {
  assert.equal(badgeText({ origin: "team", originDetail: null, source: "manual" }), "Team");
  assert.equal(badgeText({ origin: "team", originDetail: "   ", source: "manual" }), "Team");
});

test("Herkunft API zeigt den Partnernamen statt einer doppelten Beschriftung", () => {
  assert.equal(
    badgeText({ origin: "api", originDetail: "Buchungs-API", source: "marketplace" }),
    "Buchungs-API",
  );
  // Ohne Partnernamen bleibt die neutrale Beschriftung.
  assert.equal(badgeText({ origin: "api", originDetail: null, source: "marketplace" }), "Partner");
});

test("origin schlaegt source: eine API-Buchung heisst nicht mehr Marktplatz", () => {
  // Genau der beanstandete Fall: source sagt marketplace, die echte Herkunft
  // ist der Partner. Das Abzeichen muss der Herkunft folgen.
  assert.equal(
    badgeText({ origin: "api", originDetail: "Partner Nord", source: "marketplace" }),
    "Partner Nord",
  );
  assert.notEqual(
    badgeText({ origin: "api", originDetail: "Partner Nord", source: "marketplace" }),
    "Marktplatz",
  );
});

test("Rueckfall auf source, wenn origin leer ist: Altbestand bleibt wie bisher", () => {
  assert.equal(badgeText({ source: "marketplace" }), "Marktplatz");
  assert.equal(badgeText({ origin: null, source: "marketplace" }), "Marktplatz");
  assert.equal(badgeText({ origin: "", source: "marketplace" }), "Marktplatz");
  assert.equal(badgeText({ origin: "   ", source: "marketplace" }), "Marktplatz");
});

test("Kein leeres Abzeichen: Altbestand ohne Marktplatz zeigt gar keines", () => {
  assert.equal(badgeText({ source: "online" }), null);
  assert.equal(badgeText({ source: "manual" }), null);
  assert.equal(badgeText({ source: null }), null);
  assert.equal(badgeText({}), null);
});

test("Kein leeres Abzeichen bei unbekannter Herkunft", () => {
  // Ein Wert, den diese Fassung nicht kennt, darf kein Abzeichen ohne Text
  // ergeben -- und auch nicht auf source zurueckfallen und damit luegen.
  assert.equal(badgeText({ origin: "telefon", originDetail: "x", source: "marketplace" }), null);
});

test("clampOriginDetail haelt die Spaltenbreite ein", () => {
  assert.equal(clampOriginDetail(null), null);
  assert.equal(clampOriginDetail(undefined), null);
  assert.equal(clampOriginDetail("  "), null);
  assert.equal(clampOriginDetail("  Anna Muster  "), "Anna Muster");
  const lang = "x".repeat(ORIGIN_DETAIL_MAX_LENGTH + 50);
  assert.equal(clampOriginDetail(lang)?.length, ORIGIN_DETAIL_MAX_LENGTH);
});

test("Buchungs-API: Kennung 'webseite' ergibt Herkunft website, Detail bleibt der Partnername", () => {
  assert.equal(WEBSITE_PARTNER_KEY_ID, "webseite");
  assert.deepEqual(resolveBookingApiOrigin({ partnerKeyId: "webseite", partnerName: "Webseite" }), {
    origin: RESERVATION_ORIGINS.website,
    originDetail: "Webseite",
  });
});

test("Buchungs-API: jede andere Kennung bleibt Herkunft api", () => {
  assert.deepEqual(resolveBookingApiOrigin({ partnerKeyId: "globonet", partnerName: "Globonet" }), {
    origin: RESERVATION_ORIGINS.api,
    originDetail: "Globonet",
  });
  // Nur die exakte Kennung zaehlt, nicht der Name und nicht eine Abwandlung.
  assert.equal(resolveBookingApiOrigin({ partnerKeyId: "Webseite", partnerName: "Webseite" }).origin, "api");
  assert.equal(resolveBookingApiOrigin({ partnerKeyId: null, partnerName: "Webseite" }).origin, "api");
});

test("Buchungs-API: ohne Kennung und Namen bleibt es api ohne Detail", () => {
  assert.deepEqual(resolveBookingApiOrigin({}), { origin: "api", originDetail: null });
});

// Der Quelltext-Test «Buchungs-API: die Kennung kommt von der Route bis zur Herkunft»
// kommt mit der Buchungs-API (G7) zurueck; app/api/booking/v1 gibt es auf v3 noch nicht.
