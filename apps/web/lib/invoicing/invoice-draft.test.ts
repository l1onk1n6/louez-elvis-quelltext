import assert from "node:assert/strict";
import { test } from "node:test";

import {
  type InvoiceDraft,
  type InvoiceDraftLine,
  draftTotalCents,
  lineTotalCents,
  resolvePaymentIntent,
  toCustomItems,
  validateInvoiceDraft,
} from "./invoice-draft";

/**
 * Elvis' Rechnung Nr. 91 an die Garten- & Zoobedarf Schrepfer GmbH vom
 * 29.11.2026, vom Bild abgelesen: vier Touren zu CHF 1.50 je Kilometer,
 * 566 / 558 / 598 / 572 km, Summe CHF 3'441.00. Keine erfundenen Zahlen.
 */
const TOUREN: InvoiceDraftLine[] = [
  { description: "Tour 8 — 05.11.2026", quantity: 566, unitPrice: 1.5 },
  { description: "Tour 8 — 12.11.2026", quantity: 558, unitPrice: 1.5 },
  { description: "Tour 8 — 19.11.2026", quantity: 598, unitPrice: 1.5 },
  { description: "Tour 8 — 26.11.2026", quantity: 572, unitPrice: 1.5 },
];

const entwurf = (over: Partial<InvoiceDraft> = {}): InvoiceDraft => ({
  customerId: "kunde1234567890123456",
  lines: TOUREN,
  method: "transfer",
  alreadyPaid: false,
  ...over,
});

test("die vier Touren der echten Rechnung ergeben CHF 3'441.00", () => {
  assert.equal(lineTotalCents(TOUREN[0]), 84900, "566 x 1.50 = 849.00");
  assert.equal(lineTotalCents(TOUREN[1]), 83700);
  assert.equal(lineTotalCents(TOUREN[2]), 89700);
  assert.equal(lineTotalCents(TOUREN[3]), 85800);
  assert.equal(draftTotalCents(TOUREN), 344100);
});

test("gerundet wird erst nach der Multiplikation", () => {
  // 3 x 0.335 = 1.005 -> 1.01, nicht 3 x 0.34 = 1.02.
  assert.equal(lineTotalCents({ description: "x", quantity: 3, unitPrice: 0.335 }), 101);
});

test("unbrauchbare Zahlen ergeben 0 statt NaN", () => {
  assert.equal(lineTotalCents({ description: "x", quantity: Number.NaN, unitPrice: 1.5 }), 0);
  assert.equal(lineTotalCents({ description: "x", quantity: 2, unitPrice: Number.POSITIVE_INFINITY }), 0);
  assert.equal(draftTotalCents([]), 0);
});

test("ein vollstaendiger Entwurf hat keine Beanstandung", () => {
  assert.deepEqual(validateInvoiceDraft(entwurf()), []);
});

test("ohne Kunde und ohne Positionen wird beanstandet", () => {
  assert.deepEqual(validateInvoiceDraft(entwurf({ customerId: "" })), ["customer_required"]);
  assert.deepEqual(validateInvoiceDraft(entwurf({ customerId: null, lines: [] })), [
    "customer_required",
    "no_lines",
  ]);
});

test("leere Bezeichnung, Menge null und negativer Preis werden gefangen", () => {
  const issues = validateInvoiceDraft(
    entwurf({
      lines: [
        { description: "   ", quantity: 1, unitPrice: 1.5 },
        { description: "ok", quantity: 0, unitPrice: 1.5 },
        { description: "ok", quantity: 1, unitPrice: -5 },
      ],
    }),
  );
  assert.deepEqual(issues.sort(), [
    "line_description_required",
    "line_quantity_invalid",
    "line_unit_price_invalid",
  ]);
});

test("eine Gratisposition ist erlaubt, eine Rechnung ueber null nicht", () => {
  const gratis = entwurf({
    lines: [
      { description: "Tour", quantity: 100, unitPrice: 1.5 },
      { description: "Zuschlag entfaellt", quantity: 1, unitPrice: 0 },
    ],
  });
  assert.deepEqual(validateInvoiceDraft(gratis), []);
  const nullrechnung = entwurf({ lines: [{ description: "Gratis", quantity: 1, unitPrice: 0 }] });
  assert.deepEqual(validateInvoiceDraft(nullrechnung), ["total_not_positive"]);
});

test("jede Beanstandung steht nur einmal, auch bei vielen Zeilen", () => {
  const issues = validateInvoiceDraft(
    entwurf({ lines: [
      { description: "", quantity: 1, unitPrice: 1 },
      { description: "", quantity: 1, unitPrice: 1 },
      { description: "", quantity: 1, unitPrice: 1 },
    ] }),
  );
  assert.deepEqual(issues, ["line_description_required"]);
});

test("Ueberweisung ist ohne Haken eine offene Forderung", () => {
  assert.deepEqual(resolvePaymentIntent({ method: "transfer", alreadyPaid: false }), {
    method: "transfer",
    status: "pending",
  });
});

test("bar und TWINT sind bezahlt, sobald der Haken sitzt", () => {
  assert.deepEqual(resolvePaymentIntent({ method: "cash", alreadyPaid: true }), {
    method: "cash",
    status: "completed",
  });
  assert.deepEqual(resolvePaymentIntent({ method: "twint", alreadyPaid: true }), {
    method: "twint",
    status: "completed",
  });
  // Auch bar kann offen sein, wenn Elvis die Rechnung vorab schreibt.
  assert.equal(resolvePaymentIntent({ method: "cash", alreadyPaid: false }).status, "pending");
});

test("die Positionen gehen unveraendert als freie Posten weiter", () => {
  const items = toCustomItems(TOUREN);
  assert.equal(items.length, 4);
  assert.equal(items[0].name, "Tour 8 — 05.11.2026");
  assert.equal(items[0].quantity, 566);
  assert.equal(items[0].unitPrice, 1.5);
  assert.equal(items[0].deposit, 0, "eine Rechnungsposition traegt nie eine Kaution");
  // Leerzeichen am Rand wuerden auf der Rechnung stehen.
  assert.equal(toCustomItems([{ description: "  Tour  ", quantity: 1, unitPrice: 1 }])[0].name, "Tour");
});
