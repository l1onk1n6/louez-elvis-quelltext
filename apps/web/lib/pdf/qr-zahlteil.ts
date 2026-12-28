import sharp from "sharp";
import { SwissQRBill } from "swissqrbill/svg";

/**
 * Schweizer QR-Zahlteil fuer die Rechnungs-PDF.
 *
 * Der Zahlteil ist in der Schweiz der einzige Weg, auf dem ein Kunde eine
 * Rechnung mit der Banking-App bezahlen kann, ohne IBAN und Betrag von Hand
 * abzutippen. Er misst nach Vorgabe genau 210 x 105 mm.
 *
 * Die Angaben des Zahlungsempfaengers stehen NICHT im Code: sie kommen aus
 * dem Rechnungs-Schnappschuss (`InvoiceSellerSnapshot`), der seinerseits aus
 * `stores.name`, `stores.address` und `settings.bankDetails` entsteht.
 * Aendert der Shop seine Bankverbindung, aendert sich der Zahlteil mit.
 *
 * Grundsatz: faellt ein Pflichtfeld aus, wird KEIN Zahlteil gezeichnet und
 * `null` zurueckgegeben. Eine Rechnung darf nie an einem fehlenden Zahlteil
 * sterben -- ohne Zahlteil ist sie unbequem, ohne PDF ist sie wertlos.
 */

/**
 * Rasterdichte fuer `sharp`/librsvg.
 *
 * librsvg skaliert die mm-Angaben des SVG nicht linear mit der Dichte
 * (gemessen 17.12.2026: 96 -> 128 dpi, 150 -> 313 dpi, 200 -> 556 dpi).
 * 150 liefert 2584 x 1292 px auf 210 x 105 mm, also 313 dpi -- ueber der
 * Druckuntergrenze von 300 dpi, bei rund 165 KB und knapp 10 MB Spitze.
 *
 * NICHT erhoehen: die Dichte geht quadratisch in den Speicher. Mit 300
 * rastert librsvg 10335 px Breite, was den Bauhost schon einmal per
 * OOM-Killer erschlagen hat. Ein nachtraegliches `resize` repariert das
 * nicht -- der teure Zwischenschritt ist dann laengst passiert.
 */
const DICHTE = 150;

/**
 * Schrift des Zahlteils.
 *
 * Die Vorgabe der SIX erlaubt nur Helvetica, Arial, Frutiger und Liberation
 * Sans. `sharp` rastert mit librsvg, und librsvg nimmt die Schrift aus dem
 * Betriebssystem -- nicht aus dem PDF. Das Alpine-Abbild der App hatte bis
 * v2.3.1-elvis.8 GAR KEINE Schrift: jeder Buchstabe des Zahlteils kam als
 * Kaestchen heraus, nur der QR-Code (reine Grafik) war lesbar (Rechnung
 * F-2026-00030, 21.12.2026).
 *
 * Darum installiert `docker/Dockerfile.web` in der App-Stufe `fontconfig` und
 * `ttf-liberation`. fontconfig bildet "Helvetica" dort auf Liberation Sans ab
 * (laufweitengleich mit Arial/Helvetica; `swissqrbill` misst die Umbrueche
 * mit Arial-Laufweiten, also passt der Satz), und der Bau bricht ab, wenn
 * `fc-match Helvetica` etwas anderes liefert. Eine Familienliste geht nicht:
 * `swissqrbill` typisiert `fontName` auf genau die vier erlaubten Namen.
 *
 * Ohne installierte Schrift hilft kein Name: dieser Fehler laesst sich nur
 * am gebauten Abbild pruefen, nicht in der CI (der CI-Rechner hat Schriften).
 */
export const ZAHLTEIL_SCHRIFT = "Helvetica" as const;

/** Pflichtmass des Zahlteils nach Vorgabe der SIX. */
export const ZAHLTEIL_BREITE_MM = 210;
export const ZAHLTEIL_HOEHE_MM = 105;

/** Druckuntergrenze. Darunter ist der QR-Code nicht zuverlaessig scanbar. */
const MIN_DPI = 300;
const MIN_BREITE_PX = Math.floor((ZAHLTEIL_BREITE_MM / 25.4) * MIN_DPI);
const MIN_HOEHE_PX = Math.floor((ZAHLTEIL_HOEHE_MM / 25.4) * MIN_DPI);

/**
 * Entscheidet, ob eine Rechnung ueberhaupt einen Zahlteil bekommt.
 *
 * Stefans Einwand vom 17.12.2026: «Rechnungen die Bar oder Digital bezahlt
 * wurden brauchen ja auch keine». Ein Einzahlungsschein auf einer bereits
 * beglichenen Rechnung ist eine Aufforderung zur zweiten Zahlung.
 *
 * Bei Elvis ist das der Normalfall, nicht die Ausnahme: am 17.12.2026 standen
 * von 22 Zahlungen 19 auf `completed`, davon 17 bar -- kassiert wird bei der
 * Uebergabe, die Rechnung folgt danach. Uebrig bleiben die Nachbelastungen
 * (Mehrkilometer), die `pending` stehen, und genau dort gehoert er hin.
 *
 * Bewusst eng: NUR `pending` ist eine offene Forderung.
 * - `completed` ist bezahlt.
 * - `authorized` ist eine Kartenreservierung; die Karte liegt vor, ein
 *   Zahlteil waere ein zweiter Zahlweg auf dieselbe Forderung.
 * - `failed`, `cancelled`, `refunded` sind keine Forderung mehr.
 */
export function brauchtZahlteil(status: string | null | undefined): boolean {
  return status === "pending";
}

/** Nur diese beiden Waehrungen laesst die QR-Rechnung zu. */
const WAEHRUNGEN = new Set(["CHF", "EUR"]);

/** Laengengrenzen der QR-Vorgabe. 141 Zeichen Mitteilung werden abgewiesen. */
const MAX_NAME = 70;
const MAX_STRASSE = 70;
const MAX_NUMMER = 16;
const MAX_MITTEILUNG = 140;

export interface ZahlteilAdresse {
  address?: string | null;
  addressComplement?: string | null;
  postalCode?: string | null;
  city?: string | null;
  country?: string | null;
}

export interface ZahlteilQuelle {
  /** Rechnungsnummer. Wird zur Mitteilung auf dem Zahlteil. */
  number: string;
  /** "CHF" oder "EUR". Alles andere unterdrueckt den Zahlteil. */
  currency: string;
  /** Bruttobetrag als Dezimalstring, z.B. "119.00". */
  amountInclTax: string;
  /** Zahlungsempfaenger aus dem Seller-Schnappschuss der Rechnung. */
  seller: {
    /** Rueckfall fuer den Kontoinhaber: `stores.name`. */
    legalName?: string | null;
    /** Adresse des Shops, strukturiert oder als eine Zeile. */
    address?: ZahlteilAdresse | null;
    /** Freitext aus `settings.bankDetails`: Bank, IBAN, Kontoinhaber. */
    paymentDetails?: string | null;
  };
  /**
   * Zahlungspflichtiger. Optional: die QR-Rechnung darf das Feld leer
   * lassen, dann traegt der Kunde es selbst ein.
   */
  debtor?: {
    name?: string | null;
    address?: ZahlteilAdresse | null;
  } | null;
  /** Sprache der Beschriftung. Standard: DE. */
  language?: "DE" | "EN" | "FR" | "IT";
}

function text(value: string | null | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Zieht die IBAN aus dem Freitext der Bankverbindung.
 *
 * Erlaubt sind nur CH- und LI-IBAN: die QR-Rechnung kennt keine anderen.
 * Leerzeichen in der Eingabe sind ueblich ("CH32 0078 ...") und werden
 * entfernt, weil die Bibliothek die kompakte Form erwartet.
 */
export function ibanAusText(value: string | null | undefined): string | null {
  const roh = text(value);
  if (!roh) return null;

  const treffer = roh
    .toUpperCase()
    .match(/\b(?:CH|LI)[\s]?\d{2}(?:[\s]?[A-Z0-9]){17}\b/);
  if (!treffer) return null;

  const kompakt = treffer[0].replace(/\s+/g, "");
  return kompakt.length === 21 ? kompakt : null;
}

/**
 * Zieht den Kontoinhaber aus dem Freitext der Bankverbindung.
 *
 * Der Kontoinhaber weicht oft vom Shopnamen ab -- bei Elvis steht im Shop
 * "Elvis Vermietung", auf dem Konto aber "Elvis Balic Vermietung". Zahlt der
 * Kunde auf einen Namen, den die Bank nicht fuehrt, kann sie die Zahlung
 * zurueckweisen. Darum hat der Wert aus `bankDetails` Vorrang.
 */
export function kontoinhaberAusText(value: string | null | undefined): string | null {
  const roh = text(value);
  if (!roh) return null;

  const muster = [
    /Kontoinhaber(?:in)?\s*[:=]?\s*([^,;\r\n.]+)/i,
    /(?:Konto)?\s*lautend\s+auf\s*[:=]?\s*([^,;\r\n.]+)/i,
    /zugunsten\s+(?:von\s+)?([^,;\r\n.]+)/i,
    /Titulaire\s*[:=]?\s*([^,;\r\n.]+)/i,
    /Account\s+holder\s*[:=]?\s*([^,;\r\n.]+)/i,
  ];

  for (const m of muster) {
    const name = text(roh.match(m)?.[1]);
    if (name) return name.slice(0, MAX_NAME);
  }
  return null;
}

/**
 * Trennt Strasse und Hausnummer einer EINZELNEN Strassenzeile.
 *
 * Die QR-Vorgabe kennt zwei Felder, die Shop-Adresse hat eines. Laesst sich
 * keine Nummer erkennen, geht die ganze Zeile als Strasse durch -- das ist
 * zulaessig und besser als ein leeres Feld.
 *
 * Erwartet eine Zeile OHNE PLZ und Ort. Der Aufrufer trennt die vorher ab;
 * siehe {@link adresseAufloesen}.
 */
export function strasseUndNummer(value: string | null | undefined): {
  strasse: string;
  nummer?: string;
} {
  const roh = text(value);
  if (!roh) return { strasse: "" };

  const treffer = roh.match(/^(.*?)[,\s]+(\d+\s*[a-zA-Z]?(?:\s*[-/]\s*\d+\s*[a-zA-Z]?)?)$/);
  if (!treffer) return { strasse: roh.slice(0, MAX_STRASSE) };

  const strasse = text(treffer[1]);
  if (!strasse) return { strasse: roh.slice(0, MAX_STRASSE) };

  return { strasse: strasse.slice(0, MAX_STRASSE), nummer: text(treffer[2]).slice(0, MAX_NUMMER) };
}

/** Eine aufgeloeste Adresse in der Form, die die QR-Vorgabe verlangt. */
export interface AufgeloesteAdresse {
  strasse: string;
  nummer?: string;
  plz: string;
  ort: string;
  land: string;
}

/**
 * Loest eine Adresse in die Felder der QR-Vorgabe auf -- die EINZIGE Stelle,
 * an der das geschieht. Liefert `null`, wenn PLZ oder Ort nicht zu ermitteln
 * sind; dann entsteht kein Zahlteil (beim Empfaenger) bzw. kein
 * Schuldnerfeld (beim Zahlungspflichtigen).
 *
 * Zwei Wege, in dieser Reihenfolge:
 *
 * 1. **Strukturiert.** Stehen `postalCode` und `city` gefuellt da, werden sie
 *    genommen. Das ist der Normalfall fuer Kundenadressen und fuer Shops, die
 *    unter Einstellungen > Rechnungsstellung eine eigene Rechnungsadresse
 *    hinterlegt haben (`settings.billingAddress`).
 *
 * 2. **Aus einer Zeile zerlegt.** Sind die Felder leer, aber die Adresszeile
 *    traegt einen Schweizer Schluss "..., 9450 Luechingen", wird er
 *    abgetrennt. Das ist der Zustand bei Elvis: `settings.billingAddress` ist
 *    NULL, darum legt `getElvisInvoiceIdentity` die ganze Zeile
 *    "Gehrenmoosstrasse 16, 9450 Luechingen" in `address` und laesst PLZ und
 *    Ort leer (gemessen 17.12.2026).
 *
 * Weg 1 hat Vorrang, damit eine spaeter gefuellte Rechnungsadresse die
 * Zerlegung ohne Codeaenderung ausser Kraft setzt: die Eingabemaske dafuer
 * gibt es bereits.
 */
export function adresseAufloesen(
  adresse: ZahlteilAdresse | null | undefined,
): AufgeloesteAdresse | null {
  if (!adresse) return null;

  const zeile = text(adresse.address);
  if (!zeile) return null;

  const land = (text(adresse.country) || "CH").toUpperCase().slice(0, 2);

  // Weg 1: die Felder sind gefuellt.
  const plzFeld = text(adresse.postalCode);
  const ortFeld = text(adresse.city);
  if (plzFeld && ortFeld) {
    const { strasse, nummer } = strasseUndNummer(zeile);
    if (!strasse) return null;
    return { strasse, ...(nummer ? { nummer } : {}), plz: plzFeld, ort: ortFeld, land };
  }

  // Weg 2: PLZ und Ort hinten aus der Zeile loesen. CH und LI fuehren
  // vierstellige Postleitzahlen; der Ort darf Leerzeichen und Bindestriche
  // tragen ("La Chaux-de-Fonds"), aber kein Komma.
  const treffer = zeile.match(/^(.+?)[,\s]+(\d{4})\s+([^,]+?)$/);
  if (!treffer) return null;

  const rest = text(treffer[1]);
  const plz = text(treffer[2]);
  const ort = text(treffer[3]);
  if (!rest || !plz || !ort) return null;

  const { strasse, nummer } = strasseUndNummer(rest);
  if (!strasse) return null;

  return { strasse, ...(nummer ? { nummer } : {}), plz, ort, land };
}

function betragAusText(value: string | null | undefined): number | null {
  const roh = text(value).replace(/'/g, "").replace(/\s/g, "");
  if (!roh) return null;

  const zahl = Number(roh.includes(",") && !roh.includes(".") ? roh.replace(",", ".") : roh);
  if (!Number.isFinite(zahl) || zahl <= 0) return null;

  // Die QR-Vorgabe erlaubt maximal 12 Stellen inklusive zwei Nachkommastellen.
  const gerundet = Math.round(zahl * 100) / 100;
  return gerundet > 0 && gerundet <= 999_999_999.99 ? gerundet : null;
}

/**
 * Baut die Nutzlast des Zahlteils, oder `null`, wenn ein Pflichtfeld fehlt.
 *
 * Getrennt von der Rasterung, damit die Pruefung ohne `sharp` testbar ist --
 * und damit ein Fehlfall gar nicht erst eine Rasterung ausloest.
 */
export function zahlteilDaten(quelle: ZahlteilQuelle): Record<string, unknown> | null {
  const waehrung = text(quelle.currency).toUpperCase();
  if (!WAEHRUNGEN.has(waehrung)) return null;

  const betrag = betragAusText(quelle.amountInclTax);
  if (betrag === null) return null;

  const bank = quelle.seller?.paymentDetails;
  const iban = ibanAusText(bank);
  if (!iban) return null;

  const empfaenger = adresseAufloesen(quelle.seller?.address);
  if (!empfaenger) return null;

  // Kontoinhaber aus der Bankverbindung, mit Rueckfall auf den Shopnamen.
  const name = kontoinhaberAusText(bank) || text(quelle.seller?.legalName);
  if (!name) return null;

  const daten: Record<string, unknown> = {
    currency: waehrung,
    amount: betrag,
    creditor: {
      account: iban,
      name: name.slice(0, MAX_NAME),
      address: empfaenger.strasse,
      ...(empfaenger.nummer ? { buildingNumber: empfaenger.nummer } : {}),
      zip: empfaenger.plz,
      city: empfaenger.ort,
      country: empfaenger.land,
    },
  };

  // Mitteilung: die Rechnungsnummer. Ohne sie kann der Empfaenger die
  // eingehende Zahlung der Rechnung nicht zuordnen. 141 Zeichen weist die
  // Vorgabe ab, darum hart auf 140 geschnitten.
  const mitteilung = text(quelle.number);
  if (mitteilung) daten.message = mitteilung.slice(0, MAX_MITTEILUNG);

  // Entweder der Zahlungspflichtige ist vollstaendig, oder er bleibt ganz
  // weg: ein halb gefuelltes Feld weist die Vorgabe ab und kostet den
  // GANZEN Zahlteil. Bei Elvis hatten am 12.12. nur 9 von 91 Kunden eine
  // vollstaendige Adresse -- das Feld bleibt also meistens leer und wird
  // von Hand ausgefuellt, was die Vorgabe ausdruecklich erlaubt.
  const schuldnerName = text(quelle.debtor?.name);
  const schuldner = adresseAufloesen(quelle.debtor?.address);
  if (schuldnerName && schuldner) {
    daten.debtor = {
      name: schuldnerName.slice(0, MAX_NAME),
      address: schuldner.strasse,
      ...(schuldner.nummer ? { buildingNumber: schuldner.nummer } : {}),
      zip: schuldner.plz,
      city: schuldner.ort,
      country: schuldner.land,
    };
  }

  return daten;
}

/**
 * Liefert den Zahlteil als PNG-Puffer, oder `null`.
 *
 * Weg: `swissqrbill` zeichnet SVG, `sharp` rastert es mit {@link DICHTE}.
 * react-pdf kann kein SVG einbetten, darum die Rasterung.
 */
export async function renderQrZahlteil(quelle: ZahlteilQuelle): Promise<Buffer | null> {
  const daten = zahlteilDaten(quelle);
  if (!daten) return null;

  try {
    const bill = new SwissQRBill(daten as never, {
      language: quelle.language ?? "DE",
      fontName: ZAHLTEIL_SCHRIFT,
    });
    const svg = bill.toString();
    if (!svg.includes("<svg")) return null;

    // Ohne `resize`: die Dichte trifft das Sollmass schon (2584 x 1292 px),
    // und jeder Zwischenschritt kostet Speicher.
    return await sharp(Buffer.from(svg, "utf-8"), { density: DICHTE })
      .png({ compressionLevel: 9 })
      .toBuffer();
  } catch (error) {
    // Eine abgewiesene Angabe (falsche IBAN-Pruefsumme, zu langes Feld)
    // darf das PDF nicht verhindern.
    console.warn("[QR-Zahlteil] nicht erzeugt:", error instanceof Error ? error.message : error);
    return null;
  }
}

/**
 * Wie {@link renderQrZahlteil}, aber als Daten-URL fuer react-pdf `<Image>`.
 */
export async function renderQrZahlteilDataUrl(quelle: ZahlteilQuelle): Promise<string | null> {
  const png = await renderQrZahlteil(quelle);
  if (!png?.length) return null;
  return `data:image/png;base64,${png.toString("base64")}`;
}

/** Fuer den Test: die geforderte Mindestgroesse der Rasterung. */
export const ZAHLTEIL_MIN_PX = { breite: MIN_BREITE_PX, hoehe: MIN_HOEHE_PX };
