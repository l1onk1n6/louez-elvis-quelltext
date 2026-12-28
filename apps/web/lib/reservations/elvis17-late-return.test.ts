import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { getIncludedRentalKilometres } from "./mileage";
import {
  computeLateReturn,
  countLateReturnDays,
  formatLateReturnNote,
  formatLateReturnNotice,
  getDailyRate,
} from "./late-return";

/**
 * Elvis (elvis.17, Regel 24.12.2026): echtes Rueckgabedatum, 60 min Kulanz, jeder angefangene
 * Tag (24 h ab gebuchtem Ende) zum Tagestarif, keine Staffel, Freikilometer wachsen mit.
 */
const ende = new Date("2026-12-22T13:30:00.000Z"); // 22.12. 14:30 Zuerich, wie 2026-0027
const nach = (minuten: number) => new Date(ende.getTime() + minuten * 60_000);
// Opel Astra live: Limousine, products.price 49.00, pricing_mode day, base_period 1440.
const astra = {
  price: "49.00",
  pricingMode: "day",
  basePeriodMinutes: 1440,
  pricingKind: "duration",
  stockKind: "returnable",
};
const kleinwagen = {
  price: "39.00",
  pricingMode: "day",
  basePeriodMinutes: null,
  pricingKind: "duration",
  stockKind: "returnable",
};

describe("elvis.17 Tageszaehlung", () => {
  test("59 min zu spaet: Kulanz, 0 Tage", () =>
    assert.equal(countLateReturnDays(ende, nach(59)), 0));
  test("genau 60 min: noch Kulanz", () => assert.equal(countLateReturnDays(ende, nach(60)), 0));
  test("61 min: 1 Tag", () => assert.equal(countLateReturnDays(ende, nach(61)), 1));
  test("23 h: 1 Tag", () => assert.equal(countLateReturnDays(ende, nach(23 * 60)), 1));
  test("genau 24 h: 1 Tag", () => assert.equal(countLateReturnDays(ende, nach(24 * 60)), 1));
  test("25 h: 2 Tage", () => assert.equal(countLateReturnDays(ende, nach(25 * 60)), 2));
  test("frueher zurueck: 0 Tage", () => assert.equal(countLateReturnDays(ende, nach(-26 * 60)), 0));
  test("puenktlich: 0 Tage", () => assert.equal(countLateReturnDays(ende, ende), 0));
});

describe("elvis.17 Preis = Tagestarif, keine Staffel", () => {
  test("Tagestarif ist products.price bei Grunddauer 1 Tag (auch leer)", () => {
    assert.equal(getDailyRate(astra), 49);
    assert.equal(getDailyRate(kleinwagen), 39);
  });
  test("Festpreis (Transport) traegt keinen Tagestarif", () =>
    assert.equal(
      getDailyRate({
        price: "1.50",
        pricingMode: "day",
        basePeriodMinutes: null,
        pricingKind: "fixed",
      }),
      0,
    ));
  test("Woche gebucht (240), 2 Tage zu spaet: 2 x 49, nicht Staffel neu", () => {
    const r = computeLateReturn({
      bookedEnd: ende,
      actualReturn: nach(25 * 60),
      items: [{ quantity: 1, product: astra }],
      dailyMileageAllowanceKm: 100,
      timezone: "Europe/Zurich",
    });
    assert.equal(r.lateDays, 2);
    assert.equal(r.dailyRate, 49);
    assert.equal(r.amount, 98);
    assert.equal(formatLateReturnNote(r, "CHF"), "Verspätung: 2 Tage à CHF 49.00");
    assert.equal(
      formatLateReturnNotice(r, "CHF"),
      "Verspätet zurück: 2 Tage à CHF 49.00 = CHF 98.00",
    );
  });
  test("1 Tag Kleinwagen: 39, Einzahl", () => {
    const r = computeLateReturn({
      bookedEnd: ende,
      actualReturn: nach(61),
      items: [{ quantity: 1, product: kleinwagen }],
      dailyMileageAllowanceKm: 100,
    });
    assert.equal(r.amount, 39);
    assert.equal(formatLateReturnNote(r, "CHF"), "Verspätung: 1 Tag à CHF 39.00");
  });
  test("Kulanz: Betrag 0, Hinweis «innerhalb der Kulanz»", () => {
    const r = computeLateReturn({
      bookedEnd: ende,
      actualReturn: nach(59),
      items: [{ quantity: 1, product: astra }],
      dailyMileageAllowanceKm: 100,
    });
    assert.equal(r.amount, 0);
    assert.equal(r.withinGrace, true);
    assert.match(formatLateReturnNotice(r, "CHF"), /innerhalb der Kulanz/);
  });
  test("frueher zurueck: keine Rueckerstattung, Betrag 0, keine Zusatz-km", () => {
    const r = computeLateReturn({
      bookedEnd: ende,
      actualReturn: nach(-48 * 60),
      items: [{ quantity: 1, product: astra }],
      dailyMileageAllowanceKm: 100,
    });
    assert.equal(r.amount, 0);
    assert.equal(r.extraAllowanceKm, 0);
    assert.equal(r.withinGrace, false);
    assert.match(formatLateReturnNotice(r, "CHF"), /Rechtzeitig/);
  });
  test("Saisonpreis am jeweiligen Tag", () => {
    const saison = {
      ...astra,
      seasons: [{ startDate: "2026-12-23", endDate: "2026-12-31", price: "59.00" }],
    };
    // Tag 1 beginnt 22.12. 14:30 (normal 49), Tag 2 am 23.12. (Saison 59)
    const r = computeLateReturn({
      bookedEnd: ende,
      actualReturn: nach(25 * 60),
      items: [{ quantity: 1, product: saison }],
      dailyMileageAllowanceKm: 100,
      timezone: "Europe/Zurich",
    });
    assert.deepEqual(r.dayRates, [49, 59]);
    assert.equal(r.dailyRate, null);
    assert.equal(r.amount, 108);
  });
});

describe("elvis.17 Freikilometer", () => {
  const gebucht = [
    {
      startDate: new Date("2026-12-15T13:30:00.000Z"),
      endDate: ende,
      dailyMileageAllowanceKm: 100,
      mileageRatePerKm: "0.30",
    },
  ];
  test("je Zusatztag die Tagespauschale der Buchung", () => {
    const r = computeLateReturn({
      bookedEnd: ende,
      actualReturn: nach(25 * 60),
      items: [{ quantity: 1, product: astra }],
      dailyMileageAllowanceKm: 100,
    });
    assert.equal(getIncludedRentalKilometres(gebucht, "Europe/Zurich"), 700);
    assert.equal(r.extraAllowanceKm, 200);
  });
  test("unbegrenzt bleibt unbegrenzt (0 = unbegrenzt, keine Zusatz-km, Preis trotzdem)", () => {
    const r = computeLateReturn({
      bookedEnd: ende,
      actualReturn: nach(25 * 60),
      items: [{ quantity: 1, product: astra }],
      dailyMileageAllowanceKm: 0,
    });
    assert.equal(r.extraAllowanceKm, 0);
    assert.equal(r.amount, 98);
    assert.equal(
      getIncludedRentalKilometres([{ ...gebucht[0]!, dailyMileageAllowanceKm: 0 }]),
      null,
    );
  });
});
