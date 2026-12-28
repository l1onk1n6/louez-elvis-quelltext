import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildInvoiceList,
  invoicePdfHref,
  resolveInvoicePeriod,
  summarizeInvoiceList,
  toCents,
  type InvoiceListRow,
} from "./invoice-list";

/**
 * Die drei echten Belege der Anlage vom 11.12.2026, aus der Datenbank
 * gelesen: F-2026-00001 CHF 210.00 (Buchung 2026-0005), F-2026-00002
 * CHF 50.00 (2026-0006), F-2026-00003 CHF 100.00 (R2612-8126, netto 92.51,
 * Steuer 7.49). Keine erfundenen Zahlen.
 */
const zeile = (over: Partial<InvoiceListRow> = {}): InvoiceListRow => ({
  id: "inv1",
  number: "F-2026-00001",
  issueDate: "2026-12-11",
  type: "invoice",
  currency: "CHF",
  totalExclTax: "194.27",
  totalTax: "15.73",
  totalInclTax: "210.00",
  reservationId: "QVEiYq8Z_8xt0SJZ2jMMA",
  reservationNumber: "2026-0005",
  customerName: "Testkundin",
  documentId: "doc1",
  ...over,
});

test("Franken werden verlustfrei zu Rappen", () => {
  assert.equal(toCents("210.00"), 21000);
  assert.equal(toCents("92.51"), 9251);
  assert.equal(toCents("7.49"), 749);
  // Komma statt Punkt kommt aus Eingaben vor und darf nicht 0 ergeben.
  assert.equal(toCents("50,00"), 5000);
  assert.equal(toCents(null), 0);
  assert.equal(toCents("keine Zahl"), 0);
});

test("das PDF haengt an der Buchung, und ohne Dokument gibt es keinen Link", () => {
  assert.equal(
    invoicePdfHref({ reservationId: "res1", id: "inv1", documentId: "doc1" }),
    "/api/reservations/res1/invoices/inv1",
  );
  assert.equal(invoicePdfHref({ reservationId: "res1", id: "inv1", documentId: null }), null);
});

test("neueste zuerst, bei gleichem Datum die hoehere Belegnummer oben", () => {
  const liste = buildInvoiceList([
    zeile({ id: "a", number: "F-2026-00001", issueDate: "2026-12-11" }),
    zeile({ id: "c", number: "F-2026-00003", issueDate: "2026-12-11" }),
    zeile({ id: "b", number: "F-2026-00002", issueDate: "2026-12-10" }),
  ]);
  assert.deepEqual(
    liste.map((e) => e.number),
    ["F-2026-00003", "F-2026-00001", "F-2026-00002"],
  );
});

test("eine Gutschrift zaehlt negativ, auch wenn ihr Betrag positiv gespeichert ist", () => {
  const liste = buildInvoiceList([
    zeile({ id: "r", number: "F-2026-00003", totalInclTax: "100.00", totalTax: "7.49" }),
    zeile({
      id: "g",
      number: "AV-2026-00001",
      type: "credit_note",
      totalInclTax: "100.00",
      totalTax: "7.49",
    }),
  ]);
  const summe = summarizeInvoiceList(liste);
  assert.equal(summe.count, 2);
  assert.equal(summe.invoiceCount, 1);
  assert.equal(summe.creditNoteCount, 1);
  assert.equal(summe.netInclTaxCents, 0, "Rechnung und Gutschrift heben sich auf");
  assert.equal(summe.netTaxCents, 0, "auch die Steuer hebt sich auf");
});

test("eine Gutschrift mit negativ gespeichertem Betrag wird nicht doppelt gedreht", () => {
  const liste = buildInvoiceList([
    zeile({ id: "g", type: "credit_note", totalInclTax: "-100.00", totalTax: "-7.49" }),
  ]);
  assert.equal(summarizeInvoiceList(liste).netInclTaxCents, -10000);
});

test("die drei echten Belege ergeben 360.00 brutto", () => {
  const liste = buildInvoiceList([
    zeile({ id: "1", number: "F-2026-00001", totalInclTax: "210.00", totalTax: "15.73" }),
    zeile({ id: "2", number: "F-2026-00002", totalInclTax: "50.00", totalTax: "3.75" }),
    zeile({ id: "3", number: "F-2026-00003", totalInclTax: "100.00", totalTax: "7.49" }),
  ]);
  const summe = summarizeInvoiceList(liste);
  assert.equal(summe.netInclTaxCents, 36000);
  assert.equal(summe.netTaxCents, 2697);
  assert.equal(summe.currency, "CHF");
  assert.equal(summe.missingPdfCount, 0);
});

test("ein Beleg ohne PDF wird gezaehlt, nicht verschwiegen", () => {
  const liste = buildInvoiceList([zeile({ documentId: null })]);
  assert.equal(liste[0].pdfHref, null);
  assert.equal(summarizeInvoiceList(liste).missingPdfCount, 1);
});

test("verschiedene Waehrungen ergeben keine gemeinsame Summenwaehrung", () => {
  const liste = buildInvoiceList([zeile({ id: "a" }), zeile({ id: "b", currency: "EUR" })]);
  assert.equal(summarizeInvoiceList(liste).currency, null);
});

test("ohne Zeitraum gilt das laufende Jahr", () => {
  assert.deepEqual(resolveInvoicePeriod({}, new Date("2026-12-11T15:00:00Z")), {
    from: "2026-01-01",
    to: "2026-12-31",
  });
});

test("ein gueltiger Zeitraum wird uebernommen, Unsinn durch das Jahr ersetzt", () => {
  const heute = new Date("2026-12-11T15:00:00Z");
  assert.deepEqual(resolveInvoicePeriod({ from: "2026-11-01", to: "2026-11-30" }, heute), {
    from: "2026-11-01",
    to: "2026-11-30",
  });
  assert.deepEqual(resolveInvoicePeriod({ from: "gestern", to: "2026-11-30" }, heute), {
    from: "2026-01-01",
    to: "2026-11-30",
  });
});

test("ein verdrehter Zeitraum wird getauscht, nicht zu einer leeren Liste", () => {
  assert.deepEqual(
    resolveInvoicePeriod({ from: "2026-12-31", to: "2026-01-01" }, new Date("2026-12-11T15:00:00Z")),
    { from: "2026-01-01", to: "2026-12-31" },
  );
});

test("offen und bezahlt haengen an der Zahlung, nicht an der Rechnung", () => {
  const liste = buildInvoiceList([
    zeile({ id: "a", number: "F-2026-00010", paymentStatus: "completed", totalInclTax: "100.00" }),
    zeile({ id: "b", number: "F-2026-00011", paymentStatus: "pending", totalInclTax: "849.00" }),
    zeile({ id: "c", number: "F-2026-00012", paymentStatus: null, totalInclTax: "50.00" }),
  ]);
  assert.deepEqual(
    liste.map((e) => e.settlement),
    ["unknown", "open", "paid"],
    "neueste zuerst: 00012 unbekannt, 00011 offen, 00010 bezahlt",
  );
  const summe = summarizeInvoiceList(liste);
  assert.equal(summe.openCount, 1);
  assert.equal(summe.openInclTaxCents, 84900, "nur die offene Forderung zaehlt");
});

test("eine Gutschrift ist nie eine offene Forderung", () => {
  const liste = buildInvoiceList([
    zeile({ id: "g", number: "AV-2026-00001", type: "credit_note", paymentStatus: "pending" }),
  ]);
  assert.equal(liste[0].settlement, "paid");
  assert.equal(summarizeInvoiceList(liste).openCount, 0);
});

test("eine leere Liste ergibt saubere Nullen, nicht NaN", () => {
  const summe = summarizeInvoiceList([]);
  assert.equal(summe.count, 0);
  assert.equal(summe.netInclTaxCents, 0);
  assert.equal(summe.netTaxCents, 0);
  assert.equal(summe.currency, null);
  assert.equal(summe.openCount, 0);
  assert.equal(summe.openInclTaxCents, 0);
});

test("erstattete Karte ohne Gutschrift: die Rechnung bleibt bezahlt", () => {
  // Der echte Fall vom 11.12.2026: F-2026-00003 ueber CHF 100.00. Der Kunde
  // hatte online per Karte UND bar bezahlt; die Karte wurde in Stripe
  // vollstaendig erstattet, das Bargeld blieb in der Kasse. Es gibt keine
  // Gutschrift, die Forderung steht also bezahlt da -- so rechnet auch
  // getSettledPaymentAmount die erstattete Zahlung weiterhin als eingenommen.
  const [bezahlt] = buildInvoiceList([
    zeile({ id: "inv3", number: "F-2026-00003", totalInclTax: "100.00",
      totalExclTax: "92.51", totalTax: "7.49", paymentStatus: "refunded", paymentId: "p3" }),
  ]);
  assert.equal(bezahlt.settlement, "paid");

  // Und sie ist keine offene Forderung.
  const summe = summarizeInvoiceList(
    buildInvoiceList([
      zeile({ id: "a", number: "F-2026-00003", paymentStatus: "refunded" }),
      zeile({ id: "b", number: "F-2026-00004", totalInclTax: "70.00", paymentStatus: "pending" }),
    ]),
  );
  assert.equal(summe.openCount, 1);
  assert.equal(summe.openInclTaxCents, 7000);
});

test("erstattete Zahlung MIT Gutschrift ist weder bezahlt noch offen", () => {
  // Ein echtes Storno: die Erstattung erzeugt eine Gutschrift mit
  // `preceding_invoice_id` auf diesen Beleg. Dann ist die Forderung
  // zurueckgenommen -- als "bezahlt" gezaehlt wuerde sie Umsatz vortaeuschen.
  const [erstattet] = buildInvoiceList([
    zeile({ id: "inv9", number: "F-2026-00009", paymentStatus: "refunded", hasCreditNote: true }),
  ]);
  assert.equal(erstattet.settlement, "refunded");
  assert.equal(summarizeInvoiceList([erstattet]).openCount, 0);
});

test("die Gutschrift-Frage zaehlt nur bei erstatteter Zahlung", () => {
  // Eine offene Forderung bleibt offen, auch wenn eine Gutschrift daran haengt:
  // ueber den Stand entscheidet weiter die Zahlung.
  const [offen] = buildInvoiceList([zeile({ paymentStatus: "pending", hasCreditNote: true })]);
  assert.equal(offen.settlement, "open");
  const [bezahlt] = buildInvoiceList([zeile({ paymentStatus: "completed", hasCreditNote: true })]);
  assert.equal(bezahlt.settlement, "paid");
});

test("ein unbekannter Zahlungsstand bleibt unbekannt, nicht erstattet", () => {
  const [ohne] = buildInvoiceList([zeile({ paymentStatus: null })]);
  assert.equal(ohne.settlement, "unknown");
  const [fehlgeschlagen] = buildInvoiceList([zeile({ paymentStatus: "failed" })]);
  assert.equal(fehlgeschlagen.settlement, "unknown");
});
