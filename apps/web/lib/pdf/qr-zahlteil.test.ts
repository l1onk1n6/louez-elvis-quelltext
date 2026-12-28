import assert from "node:assert/strict";
import { test } from "node:test";
import { payments } from "@louez/db/schema";
import sharp from "sharp";
import { SwissQRBill } from "swissqrbill/svg";

import {
  adresseAufloesen,
  brauchtZahlteil,
  ibanAusText,
  kontoinhaberAusText,
  renderQrZahlteil,
  strasseUndNummer,
  zahlteilDaten,
  ZAHLTEIL_MIN_PX,
  ZAHLTEIL_SCHRIFT,
  type ZahlteilQuelle,
} from "./qr-zahlteil";

/**
 * Bankverbindung in der Form, in der sie in den Shop-Einstellungen steht
 * (`settings.bankDetails`): ein Freitext, kein strukturiertes Feld.
 * Wortgleich am 17.12.2026 an der laufenden Datenbank gelesen.
 */
const BANK_DETAILS =
  "Zahlungsangaben: St. Galler Kantonalbank, " +
  "IBAN CH32 0078 1627 1142 2200 0, Kontoinhaber Elvis Balic Vermietung.";

/**
 * Der Seller-Schnappschuss, wie ihn `getElvisInvoiceIdentity` heute baut:
 * die GANZE Adresse in einer Zeile, PLZ und Ort LEER, weil
 * `settings.billingAddress` NULL ist. Genau an dieser Form ist die
 * Vorgaengerfassung gescheitert.
 */
const SELLER = {
  legalName: "Elvis Vermietung",
  address: {
    address: "Gehrenmoosstrasse 16, 9450 Lüchingen",
    addressComplement: null,
    postalCode: "",
    city: "",
    country: "CH",
  },
  paymentDetails: BANK_DETAILS,
};

function quelle(patch: Partial<ZahlteilQuelle> = {}): ZahlteilQuelle {
  return {
    number: "F-2026-00005",
    currency: "CHF",
    amountInclTax: "119.00",
    seller: SELLER,
    debtor: null,
    ...patch,
  };
}

// --- Eichung des Messgeraets ----------------------------------------------
// Bevor die Pruefungen unten etwas aussagen: weist die Bibliothek einen
// halben Schuldner wirklich ab? Davon haengt ab, ob die Alles-oder-nichts-
// Regel in `zahlteilDaten` tragend ist oder nur Zierde.

test("EICHUNG: die Bibliothek weist einen halben Schuldner ab", () => {
  const gut = {
    currency: "CHF",
    amount: 119,
    creditor: {
      account: "CH3200781627114222000",
      name: "Elvis Balic Vermietung",
      address: "Gehrenmoosstrasse",
      buildingNumber: "16",
      zip: "9450",
      city: "Lüchingen",
      country: "CH",
    },
  };

  // Gutfall: geht durch. Sonst misst der Schlechtfall unten nichts.
  assert.doesNotThrow(() => new SwissQRBill(gut as never, { fontName: "Helvetica" }));

  // Schlechtfall: Schuldner ohne PLZ und Ort. Muss werfen -- und zwar
  // wegen des Schuldners, nicht wegen irgendetwas anderem.
  assert.throws(
    () =>
      new SwissQRBill(
        { ...gut, debtor: { name: "Muster Kundin", address: "Bahnhofstrasse 4" } } as never,
        { fontName: "Helvetica" },
      ),
    /debtor/i,
    "ein halber Schuldner muss den ganzen Zahlteil kosten",
  );
});

// --- Gutfall: der Fall, an dem die Vorgaengerfassung scheiterte -----------

test("die echte Elvis-Adresse aus einer Zeile ergibt einen Zahlteil", async () => {
  // Vorgaengerfassung: zahlteilDaten() lieferte hier null, weil sie PLZ und
  // Ort nur aus den Feldern las -- und die sind leer.
  const daten = zahlteilDaten(quelle()) as { creditor: Record<string, unknown> } | null;

  assert.ok(daten, "die Zeilenzerlegung muss PLZ und Ort finden");
  assert.equal(daten.creditor.name, "Elvis Balic Vermietung");
  assert.equal(daten.creditor.account, "CH3200781627114222000");
  assert.equal(daten.creditor.address, "Gehrenmoosstrasse");
  assert.equal(daten.creditor.buildingNumber, "16");
  assert.equal(daten.creditor.zip, "9450");
  assert.equal(daten.creditor.city, "Lüchingen");
  assert.equal(daten.creditor.country, "CH");
});

test("vollstaendige Angaben ergeben einen Zahlteil in Druckaufloesung", async () => {
  const png = await renderQrZahlteil(quelle());

  assert.ok(png, "vollstaendige Angaben muessen einen Puffer liefern");
  assert.ok(png.length > 20_000, `Puffer zu klein: ${png.length} Bytes`);
  assert.ok(png.length < 5_000_000, `Puffer unplausibel gross: ${png.length} Bytes`);

  // PNG-Signatur: der Puffer muss wirklich ein PNG sein, kein SVG-Text.
  assert.deepEqual([...png.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);

  // 210 x 105 mm bei mindestens 300 dpi.
  const meta = await sharp(png).metadata();
  assert.equal(meta.format, "png");
  assert.ok(
    (meta.width ?? 0) >= ZAHLTEIL_MIN_PX.breite,
    `Breite ${meta.width} unter ${ZAHLTEIL_MIN_PX.breite} px (300 dpi auf 210 mm)`,
  );
  assert.ok(
    (meta.height ?? 0) >= ZAHLTEIL_MIN_PX.hoehe,
    `Hoehe ${meta.height} unter ${ZAHLTEIL_MIN_PX.hoehe} px (300 dpi auf 105 mm)`,
  );
  // Seitenverhaeltnis 2:1 -- ein verzerrter Zahlteil wird abgelehnt.
  assert.ok(
    Math.abs((meta.width ?? 0) / (meta.height ?? 1) - 2) < 0.01,
    `Seitenverhaeltnis ${(meta.width ?? 0) / (meta.height ?? 1)} statt 2:1`,
  );
});

test("eine gefuellte Rechnungsadresse hat Vorrang vor der Zerlegung", () => {
  // Traegt der Shop unter Einstellungen > Rechnungsstellung eine eigene
  // Rechnungsadresse ein, kommen PLZ und Ort strukturiert an. Dann darf die
  // Zerlegung nicht mehr greifen -- ohne Codeaenderung.
  const daten = zahlteilDaten(
    quelle({
      seller: {
        ...SELLER,
        address: {
          address: "Industriestrasse 7",
          addressComplement: null,
          postalCode: "9450",
          city: "Altstätten",
          country: "CH",
        },
      },
    }),
  ) as { creditor: Record<string, unknown> } | null;

  assert.equal(daten?.creditor.address, "Industriestrasse");
  assert.equal(daten?.creditor.buildingNumber, "7");
  assert.equal(daten?.creditor.city, "Altstätten");
});

test("Mitteilung traegt die Rechnungsnummer und ist auf 140 Zeichen begrenzt", () => {
  const daten = zahlteilDaten(quelle({ number: "F-2026-00042" })) as { message?: string } | null;
  assert.equal(daten?.message, "F-2026-00042");

  // 141 Zeichen weist die Vorgabe ab; der Schnitt muss vorher greifen.
  const lang = zahlteilDaten(quelle({ number: "X".repeat(200) })) as { message?: string } | null;
  assert.equal(lang?.message?.length, 140);
});

test("ohne Kontoinhaber in bankDetails faellt der Zahlteil auf den Shopnamen zurueck", () => {
  const daten = zahlteilDaten(
    quelle({
      seller: { ...SELLER, paymentDetails: "SGKB, IBAN CH32 0078 1627 1142 2200 0" },
    }),
  ) as { creditor: { name: string } } | null;

  assert.equal(daten?.creditor.name, "Elvis Vermietung");
});

// --- Fehlende Pflichtfelder: null, niemals ein Wurf -----------------------
// Diese Faelle laufen ueber zahlteilDaten(), nicht ueber renderQrZahlteil():
// ein Fehlfall darf keine Rasterung ausloesen, die er nicht braucht.

test("jedes fehlende Pflichtfeld unterdrueckt nur den Zahlteil", () => {
  const faelle: Array<[string, ZahlteilQuelle]> = [
    ["bankDetails leer", quelle({ seller: { ...SELLER, paymentDetails: "" } })],
    ["bankDetails null", quelle({ seller: { ...SELLER, paymentDetails: null } })],
    ["keine IBAN im Text", quelle({ seller: { ...SELLER, paymentDetails: "SGKB, 30 Tage" } })],
    ["keine Adresse", quelle({ seller: { ...SELLER, address: null } })],
    ["Adresszeile leer", quelle({ seller: { ...SELLER, address: { ...SELLER.address, address: "" } } })],
    [
      "Adresszeile ohne PLZ/Ort",
      quelle({ seller: { ...SELLER, address: { ...SELLER.address, address: "Gehrenmoosstrasse 16" } } }),
    ],
    ["Betrag null", quelle({ amountInclTax: "0.00" })],
    ["Betrag negativ", quelle({ amountInclTax: "-50.00" })],
    ["Betrag keine Zahl", quelle({ amountInclTax: "offen" })],
    ["Waehrung USD", quelle({ currency: "USD" })],
  ];

  for (const [titel, fall] of faelle) {
    assert.equal(zahlteilDaten(fall), null, `${titel}: muss null liefern`);
  }
});

test("eine IBAN mit falscher Pruefsumme kostet den Zahlteil, nicht das PDF", async () => {
  // Die Pruefsumme prueft erst die Bibliothek, nicht zahlteilDaten(). Dieser
  // Fall muss also wirklich bis zum Wurf laufen -- und null liefern.
  const png = await renderQrZahlteil(
    quelle({
      seller: { ...SELLER, paymentDetails: "IBAN CH33 0078 1627 1142 2200 0, Kontoinhaber X" },
    }),
  );
  assert.equal(png, null, "ein Wurf wuerde die ganze Rechnung verhindern");
});

test("unvollstaendiger Zahlungspflichtiger kostet nur das Feld, nicht den Zahlteil", async () => {
  // Knapp 90 Prozent der Elvis-Kunden haben keine vollstaendige Adresse.
  const halb = zahlteilDaten(
    quelle({ debtor: { name: "Muster Kundin", address: { address: "Bahnhofstrasse 4" } } }),
  ) as { debtor?: unknown } | null;

  assert.ok(halb, "der Zahlteil muss trotzdem entstehen");
  assert.equal(halb.debtor, undefined, "das halbe Schuldnerfeld muss wegbleiben");

  const ohneName = zahlteilDaten(
    quelle({ debtor: { name: "", address: { address: "Bahnhofstrasse 4", postalCode: "9450", city: "Altstätten" } } }),
  ) as { debtor?: unknown } | null;
  assert.equal(ohneName?.debtor, undefined, "ohne Namen bleibt das Feld weg");

  // Und der Gutfall: vollstaendige Adresse kommt durch.
  const ganz = zahlteilDaten(
    quelle({
      debtor: {
        name: "Muster Kundin",
        address: { address: "Bahnhofstrasse 4", postalCode: "9450", city: "Altstätten", country: "CH" },
      },
    }),
  ) as { debtor?: Record<string, unknown> } | null;
  assert.equal(ganz?.debtor?.zip, "9450");
  assert.equal(ganz?.debtor?.city, "Altstätten");
  assert.equal(ganz?.debtor?.buildingNumber, "4");

  // Ein Zahlteil ohne Schuldner bleibt gueltig: die Vorgabe erlaubt das
  // leere Feld zum Ausfuellen von Hand.
  const png = await renderQrZahlteil(quelle({ debtor: null }));
  assert.ok(png, "ohne Zahlungspflichtigen bleibt der Zahlteil gueltig");
});

// --- Zerlegung ------------------------------------------------------------

test("IBAN wird aus dem Freitext gezogen", () => {
  assert.equal(ibanAusText("IBAN CH32 0078 1627 1142 2200 0"), "CH3200781627114222000");
  assert.equal(ibanAusText("iban ch32 0078 1627 1142 2200 0"), "CH3200781627114222000");
  assert.equal(ibanAusText("CH3200781627114222000"), "CH3200781627114222000");
  assert.equal(ibanAusText("LI21 0881 0000 2324 013A A"), "LI21088100002324013AA");
  // Keine Schweizer IBAN: die QR-Rechnung kennt nur CH und LI.
  assert.equal(ibanAusText("DE89 3704 0044 0532 0130 00"), null);
  assert.equal(ibanAusText("kein Konto hinterlegt"), null);
  assert.equal(ibanAusText(null), null);
});

test("Kontoinhaber wird aus dem Freitext gezogen", () => {
  assert.equal(kontoinhaberAusText(BANK_DETAILS), "Elvis Balic Vermietung");
  assert.equal(kontoinhaberAusText("Kontoinhaber: Muster AG, IBAN ..."), "Muster AG");
  assert.equal(kontoinhaberAusText("Kontoinhaberin Anna Muster"), "Anna Muster");
  assert.equal(kontoinhaberAusText("Nur eine Bank"), null);
});

test("Strasse und Hausnummer werden getrennt", () => {
  assert.deepEqual(strasseUndNummer("Gehrenmoosstrasse 16"), {
    strasse: "Gehrenmoosstrasse",
    nummer: "16",
  });
  assert.deepEqual(strasseUndNummer("Bahnhofstrasse 4a"), {
    strasse: "Bahnhofstrasse",
    nummer: "4a",
  });
  // Ohne erkennbare Nummer geht die ganze Zeile als Strasse durch.
  assert.deepEqual(strasseUndNummer("Postfach"), { strasse: "Postfach" });
  assert.deepEqual(strasseUndNummer(""), { strasse: "" });
});

test("Adressen werden an einer Stelle aufgeloest", () => {
  // Eine Zeile, Schweizer Schluss.
  assert.deepEqual(adresseAufloesen({ address: "Gehrenmoosstrasse 16, 9450 Lüchingen" }), {
    strasse: "Gehrenmoosstrasse",
    nummer: "16",
    plz: "9450",
    ort: "Lüchingen",
    land: "CH",
  });
  // Ohne Komma, nur mit Leerzeichen.
  assert.deepEqual(adresseAufloesen({ address: "Bahnhofstrasse 4 9000 St. Gallen" }), {
    strasse: "Bahnhofstrasse",
    nummer: "4",
    plz: "9000",
    ort: "St. Gallen",
    land: "CH",
  });
  // Ort mit Bindestrichen.
  assert.equal(adresseAufloesen({ address: "Rue Neuve 1, 2300 La Chaux-de-Fonds" })?.ort,
    "La Chaux-de-Fonds");
  // Strukturierte Felder haben Vorrang.
  assert.deepEqual(
    adresseAufloesen({ address: "Industriestrasse 7", postalCode: "9450", city: "Altstätten" }),
    { strasse: "Industriestrasse", nummer: "7", plz: "9450", ort: "Altstätten", land: "CH" },
  );
  // Scheitert die Zerlegung, ist das Ergebnis null -- klar und ohne Wurf.
  assert.equal(adresseAufloesen({ address: "Gehrenmoosstrasse 16" }), null);
  assert.equal(adresseAufloesen({ address: "Postfach" }), null);
  assert.equal(adresseAufloesen({ address: "" }), null);
  assert.equal(adresseAufloesen(null), null);
  // Eine Hausnummer allein ist keine PLZ: fuenfstellig faellt durch.
  assert.equal(adresseAufloesen({ address: "Musterweg 1, 70173 Stuttgart" }), null);
});

test("brauchtZahlteil: nur eine offene Forderung bekommt einen Zahlteil", () => {
  // Der Normalfall bei Elvis: bar kassiert bei der Uebergabe, Rechnung folgt.
  // Ein Einzahlungsschein darauf waere eine Aufforderung zur zweiten Zahlung.
  assert.equal(brauchtZahlteil("completed"), false);
  // Kartenreservierung: die Karte liegt vor, ein Zahlteil waere ein zweiter
  // Zahlweg auf dieselbe Forderung.
  assert.equal(brauchtZahlteil("authorized"), false);
  // Keine Forderung mehr.
  assert.equal(brauchtZahlteil("failed"), false);
  assert.equal(brauchtZahlteil("cancelled"), false);
  assert.equal(brauchtZahlteil("refunded"), false);
  // Die Nachbelastung (Mehrkilometer) -- der einzige Fall, der ihn braucht.
  assert.equal(brauchtZahlteil("pending"), true);
  // Unbekanntes oder fehlendes gilt nicht als offen.
  assert.equal(brauchtZahlteil(null), false);
  assert.equal(brauchtZahlteil(undefined), false);
  assert.equal(brauchtZahlteil("paid"), false);
});

test("brauchtZahlteil deckt jeden Statuswert des Schemas ab", () => {
  // Die Liste kommt aus dem Schema, nicht aus dem Kopf: eine abgeschriebene
  // Aufzaehlung veraltet still, sobald jemand einen Status ergaenzt. So faellt
  // der Test stattdessen durch und zwingt zur Entscheidung, ob der neue Wert
  // eine offene Forderung ist.
  const ausSchema = payments.status.enumValues;
  assert.ok(ausSchema.includes("pending"), "Schema muss `pending` kennen");
  assert.ok(ausSchema.length >= 2, "Schema muss mehr als einen Status kennen");
  const offen = ausSchema.filter((wert) => brauchtZahlteil(wert));
  assert.deepEqual(offen, ["pending"]);
});

/**
 * Die Vorgabe der SIX erlaubt nur Helvetica, Arial, Frutiger und Liberation
 * Sans. Die Kaestchen auf F-2026-00030 (21.12.2026) kamen daher, dass das
 * App-Abbild gar keine Schrift hatte -- das laesst sich hier NICHT pruefen
 * (der CI-Rechner hat Schriften), sondern nur am Abbild: dafuer bricht
 * `docker/Dockerfile.web` den Bau ab, wenn `fc-match Helvetica` nicht
 * Liberation Sans liefert. Dieser Test sichert die andere Haelfte: dass der
 * Zahlteil eine erlaubte Schrift anfordert, und zwar genau die, deren
 * Abbildung auf Liberation Sans der Bau prueft.
 */
test("Zahlteil verlangt eine erlaubte Schrift, die das Abbild aufloest", () => {
  assert.equal(ZAHLTEIL_SCHRIFT, "Helvetica");

  const daten = zahlteilDaten({
    number: "F-2026-00030",
    currency: "CHF",
    amountInclTax: "119.00",
    seller: { ...SELLER, paymentDetails: BANK_DETAILS },
  });
  assert.ok(daten);
  const svg = new SwissQRBill(daten as never, { language: "DE", fontName: ZAHLTEIL_SCHRIFT }).toString();
  const imSvg = new Set(
    [...svg.matchAll(/font-family="([^"]*)"/g)].map((m) => m[1]),
  );
  assert.ok(imSvg.size > 0, "das SVG traegt keine font-family");
  assert.deepEqual([...imSvg], [ZAHLTEIL_SCHRIFT]);
});
