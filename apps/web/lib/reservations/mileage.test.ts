import assert from "node:assert/strict";
import { test } from "node:test";

import {
  getIncludedRentalKilometres,
  getMileageCategoryKind,
  getMileageRateForCategories,
  getRentalMileage,
  getRentalMileageWithOverride,
  giltStundenmieteUnbegrenzt,
  hasUnlimitedMileage,
  applyAgreedDailyAllowance,
  isValidDailyAllowanceKm,
} from "./mileage";

/**
 * Elvis' Saetze vom 11.12.2026, woertlich ueber Stefan:
 *   "Bus neun Sitzer 0.50 pro km / Personenwaagen 0.30 pro km /
 *    Transporter und Lieferwagen 0.50 pro km / Anhaenger ist unbegrenzt"
 *
 * Die Kategorienamen sind die der echten Anlage, am 11.12. aus der Datenbank
 * gelesen (13 Kategorien) -- nicht erfunden. Vorher gemessen: Transporter 0.70,
 * "Bus 9 Sitzer" 0.30, alle vier Anhaenger-Kategorien 0.30 ab 100 Freikilometern.
 */
const ECHTE_KATEGORIEN = [
  { name: "Kleinwagen", art: "car", satz: 0.3 },
  { name: "Kombi", art: "car", satz: 0.3 },
  { name: "Limousine", art: "car", satz: 0.3 },
  { name: "SUV", art: "car", satz: 0.3 },
  { name: "Bus 9 Sitzer", art: "bus", satz: 0.5 },
  { name: "Transporter Klein", art: "transporter", satz: 0.5 },
  { name: "Transporter Mittel", art: "transporter", satz: 0.5 },
  { name: "Transporter Gross", art: "transporter", satz: 0.5 },
  { name: "Anhänger 2700", art: "trailer", satz: 0 },
  { name: "AutoTransport-Anhänger", art: "trailer", satz: 0 },
  { name: "Kipperanhänger", art: "trailer", satz: 0 },
  { name: "Kleiner Anhänger", art: "trailer", satz: 0 },
  { name: "Transport", art: "none", satz: 0 },
] as const;

test("jede echte Kategorie der Anlage bekommt Elvis' Satz", () => {
  for (const { name, art, satz } of ECHTE_KATEGORIEN) {
    assert.equal(getMileageCategoryKind(name), art, `Art von ${name}`);
    assert.equal(getMileageRateForCategories([name]), satz, `Satz von ${name}`);
  }
});

test("ein Anhaenger faehrt unbegrenzt: keine Freikilometer und kein Satz", () => {
  for (const name of ["Anhänger 2700", "Kipperanhänger", "Kleiner Anhänger", "AutoTransport-Anhänger"]) {
    const m = getRentalMileage([name]);
    assert.equal(m.mileageRatePerKm, "0.00", `Satz von ${name}`);
    assert.equal(m.dailyMileageAllowanceKm, 0, `Freikilometer von ${name}`);
  }
});

test("die Reihenfolge der Erkennung haelt: AutoTransport-Anhaenger ist ein Anhaenger, kein Transporter", () => {
  assert.equal(getMileageCategoryKind("AutoTransport-Anhänger"), "trailer");
  assert.equal(getMileageCategoryKind("Transporter Mittel"), "transporter");
  // "Transport" ist die Kategorie des Chauffeur-Service, kein Fahrzeug.
  assert.equal(getMileageCategoryKind("Transport"), "none");
});

test("eine neue Anhaenger- oder Buskategorie faellt nicht mehr durch das Raster", () => {
  assert.equal(getMileageCategoryKind("Anhänger 1500"), "trailer");
  assert.equal(getMileageCategoryKind("Pferdeanhänger"), "trailer");
  assert.equal(getMileageCategoryKind("Kleinbus"), "bus");
  assert.equal(getMileageCategoryKind("Lieferwagen"), "transporter");
});

test("gemischte Buchung: der hoechste Satz gilt", () => {
  assert.equal(getMileageRateForCategories(["Kleiner Anhänger", "Transporter Mittel"]), 0.5);
  assert.equal(getMileageRateForCategories(["Kleinwagen", "Bus 9 Sitzer"]), 0.5);
  assert.equal(getMileageRateForCategories(["Kleinwagen", "Transport"]), 0.3);
  assert.equal(getMileageRateForCategories(["Kleiner Anhänger"]), 0);
});

test("unbekannte Kategorie und leere Angabe bleiben beim bisherigen Rueckfall 0.30", () => {
  assert.equal(getMileageRateForCategories(["Heissluftballon"]), 0.3);
  assert.equal(getMileageRateForCategories([null]), 0.3);
  assert.equal(getMileageRateForCategories([]), 0);
});

const rental = {
  startDate: new Date("2026-10-24T10:00:00+02:00"),
  endDate: new Date("2026-10-25T10:00:00+01:00"),
  dailyMileageAllowanceKm: 100,
  mileageRatePerKm: "0.30",
};

test("a single local rental day includes 100 km across the autumn clock change", () => {
  assert.equal(getIncludedRentalKilometres([rental], "Europe/Zurich"), 100);
});

test("separately booked rental segments each contribute their included kilometres", () => {
  const extension = { ...rental, startDate: rental.endDate, endDate: new Date("2026-10-27T10:00:00+01:00") };
  assert.equal(getIncludedRentalKilometres([rental, extension], "Europe/Zurich"), 300);
});

test("legacy unlimited rental agreements remain unlimited", () => {
  assert.equal(getIncludedRentalKilometres([{ ...rental, dailyMileageAllowanceKm: 0 }], "Europe/Zurich"), null);
});

test("Geraet ohne Kilometerpreis faehrt unbegrenzt, nicht mit null Freikilometern", () => {
  // Stefan am 11.12.2026 woertlich: «Anhaenger ist unbegrenzt». Bis zum
  // 12.12. lieferte diese Lage 0 statt null -- rechnerisch folgenlos, weil
  // mit Preis 0 multipliziert wird, aber auf Vertrag und Rechnung stand
  // dadurch kein Wort zu den Kilometern.
  assert.equal(
    getIncludedRentalKilometres([{ ...rental, dailyMileageAllowanceKm: 0, mileageRatePerKm: "0.00" }], "Europe/Zurich"),
    null,
  );
});

test("null Freikilometer heisst unbegrenzt, egal welcher Preis danebensteht", () => {
  // Die alte Schreibweise (Preis groesser null) und die der Anhaenger
  // (Preis null) muessen dasselbe bedeuten.
  for (const satz of ["0.00", "0.30", "0.50"]) {
    assert.equal(
      getIncludedRentalKilometres([{ ...rental, dailyMileageAllowanceKm: 0, mileageRatePerKm: satz }], "Europe/Zurich"),
      null,
      `Preis ${satz} haette unbegrenzt ergeben muessen`,
    );
  }
});

test("der Schalter erzwingt unbegrenzt und laesst den Preis stehen", () => {
  const ohne = getRentalMileageWithOverride(["Transporter Mittel"]);
  assert.deepEqual(ohne, { dailyMileageAllowanceKm: 100, mileageRatePerKm: "0.50" });

  const mit = getRentalMileageWithOverride(["Transporter Mittel"], { unlimited: true });
  // Preis bleibt sichtbar: so ist nachlesbar, was ohne die Zusage gegolten haette.
  assert.deepEqual(mit, { dailyMileageAllowanceKm: 0, mileageRatePerKm: "0.50" });
  assert.equal(hasUnlimitedMileage(mit), true);
  assert.equal(hasUnlimitedMileage(ohne), false);
});

test("Lieferwagen auf Stundenmiete faehrt unbegrenzt, Personenwagen nicht", () => {
  // Elvis am 12.12.2026: «Lieferwagen bleibt bei Stundenmiete km unbegrenzt»,
  // fuer Personenwagen bleiben 100 km je Tag und 0.30 pro Mehrkilometer.
  const zwei = (von: string, bis: string) => [new Date(von), new Date(bis)] as const;
  const [start, ende] = zwei("2026-12-12T08:30:00Z", "2026-12-12T10:30:00Z"); // 2 Stunden

  assert.equal(giltStundenmieteUnbegrenzt(["Transporter Mittel"], start, ende), true);
  assert.equal(giltStundenmieteUnbegrenzt(["Lieferwagen"], start, ende), true);
  // Personenwagen: unberuehrt.
  assert.equal(giltStundenmieteUnbegrenzt(["Kleinwagen"], start, ende), false);
  assert.equal(giltStundenmieteUnbegrenzt(["Bus 9 Sitzer"], start, ende), false);

  // Ab einem vollen Tag gilt die Regel nicht mehr.
  const [a, b] = zwei("2026-12-12T08:30:00Z", "2026-12-13T08:30:00Z");
  assert.equal(giltStundenmieteUnbegrenzt(["Transporter Mittel"], a, b), false);
  // Knapp darunter schon.
  const [c, d] = zwei("2026-12-12T08:30:00Z", "2026-12-13T08:29:00Z");
  assert.equal(giltStundenmieteUnbegrenzt(["Transporter Mittel"], c, d), true);

  // Ohne Zeitraum keine Regel -- und keine Ausnahme.
  assert.equal(giltStundenmieteUnbegrenzt(["Transporter Mittel"], null, ende), false);
});

test("die Werte der Buchung folgen der Stundenmiete-Regel", () => {
  const start = new Date("2026-12-12T08:30:00Z");
  const ende = new Date("2026-12-12T10:30:00Z");

  // Der echte Fall: Citroen Jumper, zwei Stunden (Buchung 2026-0008).
  const kurz = getRentalMileageWithOverride(["Transporter Mittel"], { startDate: start, endDate: ende });
  assert.deepEqual(kurz, { dailyMileageAllowanceKm: 0, mileageRatePerKm: "0.50" });

  // Derselbe Wagen fuer einen ganzen Tag: Regel wie bisher.
  const lang = getRentalMileageWithOverride(["Transporter Mittel"], {
    startDate: start,
    endDate: new Date("2026-12-14T08:30:00Z"),
  });
  assert.deepEqual(lang, { dailyMileageAllowanceKm: 100, mileageRatePerKm: "0.50" });

  // Personenwagen, zwei Stunden: 100 Freikilometer bleiben.
  const pkw = getRentalMileageWithOverride(["Kleinwagen"], { startDate: start, endDate: ende });
  assert.deepEqual(pkw, { dailyMileageAllowanceKm: 100, mileageRatePerKm: "0.30" });

  // Der Handschalter sticht weiterhin, auch beim Personenwagen.
  const geklickt = getRentalMileageWithOverride(["Kleinwagen"], {
    unlimited: true, startDate: start, endDate: new Date("2026-12-14T08:30:00Z"),
  });
  assert.equal(geklickt.dailyMileageAllowanceKm, 0);
});

// Selbstmiete, 21.12.2026: die beim Kundenlink abgemachten Freikilometer
// ersetzen die Fahrzeugvorgabe; 0 heisst unbegrenzt, NULL laesst die Vorgabe.
test("Selbstmiete: abgemachte Freikilometer ersetzen die Fahrzeugvorgabe", () => {
  const vorgabe = getRentalMileage(["Kleinwagen"]);
  assert.deepEqual(applyAgreedDailyAllowance(vorgabe, null), vorgabe);
  assert.deepEqual(applyAgreedDailyAllowance(vorgabe, undefined), vorgabe);
  assert.deepEqual(applyAgreedDailyAllowance(vorgabe, 250), { dailyMileageAllowanceKm: 250, mileageRatePerKm: "0.30" });
  const unbegrenzt = applyAgreedDailyAllowance(vorgabe, 0);
  assert.equal(hasUnlimitedMileage(unbegrenzt), true);
  assert.equal(unbegrenzt.mileageRatePerKm, "0.30");
});

test("Selbstmiete: Rueckgabe rechnet mit den abgemachten Freikilometern", () => {
  const start = new Date("2026-12-22T08:00:00Z");
  const end = new Date("2026-12-24T08:00:00Z");
  const vorgabe = getRentalMileage(["Kleinwagen"]);
  const abgemacht = applyAgreedDailyAllowance(vorgabe, 250);
  assert.equal(getIncludedRentalKilometres([{ startDate: start, endDate: end, ...vorgabe }], "Europe/Zurich"), 200);
  assert.equal(getIncludedRentalKilometres([{ startDate: start, endDate: end, ...abgemacht }], "Europe/Zurich"), 500);
  const unbegrenzt = applyAgreedDailyAllowance(vorgabe, 0);
  assert.equal(getIncludedRentalKilometres([{ startDate: start, endDate: end, ...unbegrenzt }], "Europe/Zurich"), null);
  // Ein Anhaenger (Vorgabe unbegrenzt) mit abgemachten 100 km faehrt nicht mehr unbegrenzt.
  const anhaenger = applyAgreedDailyAllowance(getRentalMileage(["Kipperanhänger"]), 100);
  assert.equal(getIncludedRentalKilometres([{ startDate: start, endDate: end, ...anhaenger }], "Europe/Zurich"), 200);
});

test("Selbstmiete: nur ganze Freikilometer von 0 bis 10000 sind gueltig", () => {
  for (const ok of [0, 1, 100, 10_000]) assert.equal(isValidDailyAllowanceKm(ok), true, String(ok));
  for (const schlecht of [-1, 1.5, 10_001, Number.NaN, "100", null, undefined]) {
    assert.equal(isValidDailyAllowanceKm(schlecht), false, String(schlecht));
  }
});
