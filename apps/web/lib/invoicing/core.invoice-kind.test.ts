import assert from "node:assert/strict";
import { test } from "node:test";

import { invoiceKindForPayment } from "./core";

/**
 * Die Art einer Rechnung haengt am Anlass, nicht an der Reihenfolge.
 *
 * Vorher entschied `firstInvoice ? "complementary" : "initial"` in
 * `service.ts` allein daran, ob fuer die Buchung schon eine Rechnung
 * existierte. Dadurch trug eine Mehrkilometer-Nachbelastung, die als erste
 * Rechnung entstand, das Etikett `initial` (gemessen am Betrieb:
 * F-2026-00010 ueber CHF 99.60), und die Mietrechnung derselben Buchung
 * `complementary` (F-2026-00011). Beides war verdreht.
 */

test("Mietzahlung ohne Vorrechnung ist die Erstrechnung", () => {
  assert.equal(
    invoiceKindForPayment({ paymentType: "rental", hasRentalInvoice: false }),
    "initial",
  );
});

test("Mehrkilometer-Nachbelastung ist nie eine Erstrechnung, auch als erste Rechnung nicht", () => {
  // Ein Fall aus dem Betrieb: die Nachbelastung entstand vor der Mietrechnung.
  assert.equal(
    invoiceKindForPayment({ paymentType: "adjustment", hasRentalInvoice: false }),
    "complementary",
  );
});

test("Mietrechnung bleibt Erstrechnung, auch wenn eine Nachbelastung ihr zuvorkam", () => {
  // Gegenstueck zu diesem Fall: `hasRentalInvoice` fragt nach einer
  // Rechnung aus einer MIETzahlung, die gibt es hier noch nicht.
  assert.equal(
    invoiceKindForPayment({ paymentType: "rental", hasRentalInvoice: false }),
    "initial",
  );
});

test("Schaden und Kautionseinzug sind Nachbelastungen", () => {
  for (const paymentType of ["damage", "deposit_capture"]) {
    assert.equal(
      invoiceKindForPayment({ paymentType, hasRentalInvoice: false }),
      "complementary",
      `${paymentType} muss eine Nachbelastung sein`,
    );
  }
});

test("die zweite Mietzahlung einer Verlaengerung ist eine Nachbelastung", () => {
  // `lib/reservations/extension-service.ts` legt fuer eine Verlaengerung eine
  // zweite Zahlung vom Typ `rental` an. Ohne diese Bedingung truege eine
  // Buchung zwei Rechnungen mit `initial`, und
  // `prepareInitialInvoiceEmailDelivery` sucht die Mietrechnung genau
  // darueber — bei zwei Treffern nimmt sie eine beliebige.
  assert.equal(
    invoiceKindForPayment({ paymentType: "rental", hasRentalInvoice: true }),
    "complementary",
  );
});

test("genau eine Rechnung je Buchung traegt initial", () => {
  // Der ganze Lebenslauf einer Buchung mit Verlaengerung und
  // Mehrkilometern, in der Reihenfolge, in der die Zahlungen entstehen.
  const verlauf: { paymentType: string }[] = [
    { paymentType: "adjustment" }, // Nachbelastung vor der Mietrechnung
    { paymentType: "rental" }, // die Mietrechnung
    { paymentType: "rental" }, // Verlaengerung
    { paymentType: "damage" },
    { paymentType: "deposit_capture" },
  ];
  let hasRentalInvoice = false;
  const arten = verlauf.map((zahlung) => {
    const art = invoiceKindForPayment({ paymentType: zahlung.paymentType, hasRentalInvoice });
    if (zahlung.paymentType === "rental") hasRentalInvoice = true;
    return art;
  });
  assert.deepEqual(arten, [
    "complementary",
    "initial",
    "complementary",
    "complementary",
    "complementary",
  ]);
  assert.equal(arten.filter((art) => art === "initial").length, 1);
});
