import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  customerReturnConfirmationContent,
  ownerReturnNoticeContent,
  returnLinkEmailContent,
  type CustomerReturnSummary,
} from "./util.return-link";

/** Elvis (elvis.19): Texte der Rueckgabe per Link -- deutsch, ohne fremdes HTML. */

describe("Mail mit dem Link", () => {
  const mail = returnLinkEmailContent({
    firstName: "Ada <b>",
    storeName: "Elvis Vermietung",
    reservationNumber: "2027-0001",
    vehicle: "Opel Astra",
    url: "https://buchung.example/rueckgabe/tok?a=1&b=2",
    validUntil: "17.01.2027 10:00",
  });
  test("Betreff nennt Buchung und Laden", () =>
    assert.equal(mail.subject, "Rückgabe selbst erfassen – #2027-0001 - Elvis Vermietung"));
  test("Link und Gueltigkeit stehen drin, Eingaben sind maskiert", () => {
    assert.ok(mail.html.includes('href="https://buchung.example/rueckgabe/tok?a=1&amp;b=2"'));
    assert.ok(mail.html.includes("17.01.2027 10:00"));
    assert.ok(mail.html.includes("Ada &lt;b&gt;"));
    assert.ok(!mail.html.includes("<b>"));
  });
});

const summary: CustomerReturnSummary = {
  reservationNumber: "2027-0001",
  storeName: "Elvis Vermietung",
  firstName: "Ada",
  customerName: "Ada Lovelace",
  returnedAt: "12.01.2027 18:05",
  returnAddress: "Bahnhofstrasse 1, 8001 Zürich",
  odometerKm: 12_345,
  operatingHours: [],
  damageDescription: null,
  excessKm: 0,
  mileageAmount: 0,
  lateDays: 0,
  lateAmount: 0,
  currency: "CHF",
};

describe("Bestaetigung an den Kunden", () => {
  test("ohne Nachbelastung: keine Zusatzrechnung angekuendigt", () => {
    const mail = customerReturnConfirmationContent(summary, { hasProtocol: true });
    assert.equal(mail.subject, "Rückgabe erfasst – #2027-0001 - Elvis Vermietung");
    assert.ok(mail.html.includes(`Kilometerstand: ${(12_345).toLocaleString("de-CH")} km`));
    assert.ok(mail.html.includes("Rückgabeprotokoll finden Sie im Anhang"));
    assert.ok(!mail.html.includes("Zusatzrechnung"));
    assert.ok(mail.html.includes("Kaution"));
  });
  test("mit Verspaetung und Mehrkilometern", () => {
    const mail = customerReturnConfirmationContent(
      { ...summary, excessKm: 40, mileageAmount: 20, lateDays: 2, lateAmount: 98 },
      { hasProtocol: false },
    );
    assert.ok(mail.html.includes("Mehrkilometer: 40 km · CHF 20.00"));
    assert.ok(mail.html.includes("Verspätung: 2 Tage · CHF 98.00"));
    assert.ok(mail.html.includes("Zusatzrechnung"));
    assert.ok(!mail.html.includes("im Anhang"));
  });
});

describe("Meldung an Elvis", () => {
  test("nennt Kunde, Schaden und den Weg zur Buchung", () => {
    const mail = ownerReturnNoticeContent(
      { ...summary, damageDescription: "Kratzer hinten links" },
      "https://app.example/dashboard/reservations/res_1",
    );
    assert.equal(mail.subject, "Rückgabe durch Kunde per Link – #2027-0001");
    assert.ok(mail.html.includes("Ada Lovelace hat die Rückgabe"));
    assert.ok(mail.html.includes("Gemeldete Schäden: Kratzer hinten links"));
    assert.ok(mail.html.includes("Kaution in der Buchung freigeben"));
    assert.ok(mail.html.includes('href="https://app.example/dashboard/reservations/res_1"'));
  });
});
