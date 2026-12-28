import assert from "node:assert/strict";
import { test } from "node:test";

import {
  QUOTE_VALIDITY_HOURS,
  isQuoteAcceptable,
  isQuoteExpired,
  quoteExpiresAtFrom,
} from "./util.quote-expiry";

const AT = (iso: string) => new Date(iso);

test("die Frist liegt genau 24 Stunden nach der Aussendung", () => {
  assert.equal(QUOTE_VALIDITY_HOURS, 24);
  assert.equal(
    quoteExpiresAtFrom(AT("2026-12-17T08:00:00.000Z")).toISOString(),
    "2026-12-18T08:00:00.000Z",
  );
  // Ueber eine Sommerzeitgrenze hinweg: 24 echte Stunden, keine Kalendertage.
  assert.equal(
    quoteExpiresAtFrom(AT("2027-03-28T01:30:00.000Z")).toISOString(),
    "2027-03-29T01:30:00.000Z",
  );
});

test("innerhalb der Frist ist ein Angebot annehmbar, danach nicht mehr", () => {
  const sent = AT("2026-12-17T08:00:00.000Z");
  const quote = { status: "quote", quoteExpiresAt: quoteExpiresAtFrom(sent) };

  // Eine Minute vor Fristende: annehmbar.
  assert.equal(isQuoteExpired(quote, AT("2026-12-18T07:59:00.000Z")), false);
  assert.equal(isQuoteAcceptable(quote, AT("2026-12-18T07:59:00.000Z")), true);

  // Eine Minute danach: abgelaufen.
  assert.equal(isQuoteExpired(quote, AT("2026-12-18T08:01:00.000Z")), true);
  assert.equal(isQuoteAcceptable(quote, AT("2026-12-18T08:01:00.000Z")), false);
});

test("die Sekunde des Fristendes zaehlt bereits als abgelaufen", () => {
  const quote = { status: "quote", quoteExpiresAt: AT("2026-12-18T08:00:00.000Z") };
  assert.equal(isQuoteExpired(quote, AT("2026-12-18T08:00:00.000Z")), true);
  assert.equal(isQuoteAcceptable(quote, AT("2026-12-18T08:00:00.000Z")), false);
  assert.equal(isQuoteExpired(quote, AT("2026-12-18T07:59:59.999Z")), false);
});

test("ohne Frist laeuft ein Angebot nie ab (Altbestand vor Wanderung 0107)", () => {
  for (const ohne of [null, undefined]) {
    const alt = { status: "quote", quoteExpiresAt: ohne };
    assert.equal(isQuoteExpired(alt, AT("2099-01-01T00:00:00.000Z")), false);
    assert.equal(isQuoteAcceptable(alt, AT("2099-01-01T00:00:00.000Z")), true);
  }
});

test("nur ein Angebot kann ablaufen — ein anderer Status nie", () => {
  const laengstVorbei = AT("2020-01-01T00:00:00.000Z");
  const jetzt = AT("2026-12-17T12:00:00.000Z");
  for (const status of ["pending", "confirmed", "ongoing", "completed", "cancelled", "rejected", "declined"]) {
    assert.equal(
      isQuoteExpired({ status, quoteExpiresAt: laengstVorbei }, jetzt),
      false,
      `${status} darf nie als abgelaufen gelten`,
    );
    assert.equal(
      isQuoteAcceptable({ status, quoteExpiresAt: null }, jetzt),
      false,
      `${status} darf nie als annehmbar gelten`,
    );
  }
});
