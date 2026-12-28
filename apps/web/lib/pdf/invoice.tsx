import { formatStoreDate } from "@/lib/utils/store-date";
import type { ComponentType, PropsWithChildren } from "react";
import {
  Document as BaseDocument,
  Page as BasePage,
  StyleSheet,
  Text as BaseText,
  View as BaseView,
  Image as BaseImage,
} from "@react-pdf/renderer";

import type {
  InvoiceBuyerSnapshot,
  InvoiceLineSnapshot,
  InvoiceSellerSnapshot,
  InvoiceVatBreakdownSnapshot,
} from "@louez/types";

import { formatRentalMileageTerms } from "./mileage-terms";
import { createContractStyles } from "./styles";
import { getInvoicePdfTranslations, type InvoicePdfLocale } from "./invoice-i18n";
import { getConfiguredFormatLocale } from "@/lib/i18n/configured-format-locale";

type PdfComponent = ComponentType<PropsWithChildren<Record<string, unknown>>>;
const Document = BaseDocument as unknown as PdfComponent;
const Page = BasePage as unknown as PdfComponent;
const Text = BaseText as unknown as PdfComponent;
const View = BaseView as unknown as PdfComponent;
const Image = BaseImage as unknown as PdfComponent;

/**
 * Umrechnung Millimeter -> PDF-Punkt. react-pdf rechnet in Punkt
 * (1 pt = 1/72 Zoll), die Vorgabe der SIX in Millimeter.
 * 210 mm = 595.28 pt, 105 mm = 297.64 pt.
 */
const MM = 72 / 25.4;

const invoiceStyles = StyleSheet.create({
  /**
   * Seite des QR-Zahlteils: ohne jeden Seitenrand, Inhalt buendig am
   * unteren Blattrand. Ein Rand hier wuerde den Zahlteil verschieben und
   * damit das Pflichtmass verfehlen.
   */
  qrPage: {
    paddingTop: 0,
    paddingBottom: 0,
    paddingHorizontal: 0,
    justifyContent: "flex-end",
  },
  /**
   * Pflichtmass nach Vorgabe der SIX: exakt 210 x 105 mm. Nicht skalieren,
   * nicht zentrieren -- ein Automat der Bank liest den Beleg nach festen
   * Abstaenden zum Blattrand.
   */
  qrZahlteil: {
    width: 210 * MM,
    height: 105 * MM,
  },
  legalLine: { fontSize: 7, color: "#666666", marginTop: 2 },
  lineDescription: { flex: 3.2 },
  lineQuantity: { flex: 0.6, textAlign: "center" },
  lineMoney: { flex: 1.3, textAlign: "right" },
  lineVat: { flex: 0.8, textAlign: "right" },
  vatTable: { marginTop: 12, width: 300, alignSelf: "flex-end" },
  vatReason: { fontSize: 7, color: "#737373", marginTop: 2 },
  paymentBox: {
    marginTop: 14,
    backgroundColor: "#fafafa",
    borderRadius: 4,
    padding: 10,
  },
  paymentRow: { flexDirection: "row", marginBottom: 2 },
  paymentLabel: { width: 125, fontSize: 8, color: "#666666" },
  paymentValue: { flex: 1, fontSize: 8, color: "#333333" },
  legalMentions: {
    marginTop: 18,
    paddingTop: 9,
    borderTopWidth: 1,
    borderTopColor: "#eeeeee",
  },
  legalMention: { fontSize: 6.8, color: "#737373", marginBottom: 2, lineHeight: 1.35 },
  paymentDetailsBlock: {
    marginTop: 14,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: "#DDDDDD",
  },
  paymentDetailsText: {
    fontSize: 9,
    color: "#222222",
  },
  footer: {
    position: "absolute",
    bottom: 24,
    left: 40,
    right: 40,
    fontSize: 6.5,
    color: "#737373",
    textAlign: "center",
  },
});

export interface InvoiceDocumentProps {
  type: "invoice" | "credit_note";
  number: string;
  issueDate: string;
  currency: string;
  locale: InvoicePdfLocale;
  primaryColor?: string;
  logoUrl?: string | null;
  seller: InvoiceSellerSnapshot;
  buyer: InvoiceBuyerSnapshot;
  lines: InvoiceLineSnapshot[];
  vatBreakdown: InvoiceVatBreakdownSnapshot[];
  totals: { totalExclTax: string; totalTax: string; totalInclTax: string };
  processingRule: "b2b" | "b2c";
  payment: { method: string; paidAt: Date | null; amount: string } | null;
  precedingInvoice?: { number: string; issueDate: string };
  rentalPeriod?: {
    timezone?: string;
    agreedStart: Date;
    agreedEnd: Date;
    dailyMileageAllowanceKm?: number;
    mileageRatePerKm?: string;
    actualStart: Date | null;
    actualEnd: Date | null;
  };
  /**
   * Schweizer QR-Zahlteil als PNG-Daten-URL, erzeugt von
   * `lib/pdf/qr-zahlteil.ts`. Fehlt er (null/undefined), entsteht die
   * Rechnung unveraendert wie bisher -- ohne Zahlteil, aber vollstaendig.
   */
  qrZahlteilDataUrl?: string | null;
}

function formatMoney(value: string, locale: InvoicePdfLocale, currency: string): string {
  return new Intl.NumberFormat(getConfiguredFormatLocale(locale).intl, {
    style: "currency",
    currency,
  })
    .format(Number(value))
    .replace(/\u00A0|\u202F/g, " ");
}

function formatDate(value: string | Date, locale: InvoicePdfLocale): string {
  const date = value instanceof Date ? value : new Date(`${value}T12:00:00Z`);
  return new Intl.DateTimeFormat(getConfiguredFormatLocale(locale).intl, {
    dateStyle: "long",
    timeZone: "UTC",
  }).format(date);
}

function formatRentalDate(value: Date, locale: InvoicePdfLocale, timezone?: string): string {
  return formatStoreDate(value, timezone, "FULL_DATE", locale) + " · " + formatStoreDate(value, timezone, "TIME_ONLY", locale);
}

function renderAddressBlock(
  address: InvoiceSellerSnapshot["address"] | InvoiceBuyerSnapshot["address"],
) {
  if (!address) return null;
  return (
    <>
      <Text>{address.address}</Text>
      {address.addressComplement ? <Text>{address.addressComplement}</Text> : null}
      {(address.postalCode || address.city) && (
        <Text>{[address.postalCode, address.city].filter(Boolean).join(" ")}</Text>
      )}
      <Text>{address.country}</Text>
    </>
  );
}

export const InvoiceDocument = (props: InvoiceDocumentProps) => {
  const t = getInvoicePdfTranslations(props.locale);
  const mileageTerms = formatRentalMileageTerms(props.rentalPeriod, props.locale, props.currency);
  const styles = createContractStyles(props.primaryColor ?? "#0066FF", props.locale);
  const sellerCountry = props.seller.address.country?.toUpperCase();
  const isElvisRental = sellerCountry === "CH" &&
    props.seller.legalName.trim().toLowerCase() === "elvis vermietung";
  const sellerRegistration =
    sellerCountry === "CH"
      ? "UID"
      : props.seller.companyNumberScheme === "be_bce"
        ? "BCE"
        : "SIREN";
  const buyerName =
    props.buyer.customerType === "business" && props.buyer.companyName
      ? props.buyer.companyName
      : `${props.buyer.firstName} ${props.buyer.lastName}`;
  const rentalDays = props.rentalPeriod
    ? Math.max(1, Math.ceil((props.rentalPeriod.agreedEnd.getTime() - props.rentalPeriod.agreedStart.getTime()) / 86_400_000))
    : 1;
  const isRentalLine = (line: InvoiceLineSnapshot) =>
    Boolean(props.rentalPeriod) &&
    (line.id === "charge:rental" || /^[A-Za-z0-9_-]{10,}$/.test(line.id));

  const rentalStyles = createContractStyles("#0066FF", props.locale);

  return (
    <Document>
      <Page size="A4" style={styles.page} wrap>
        <View style={styles.header}>
          <View style={styles.logoContainer}>
            {props.logoUrl ? <Image src={props.logoUrl} style={styles.logo} /> : <Text style={styles.storeName}>{props.seller.legalName}</Text>}
          </View>
          <View style={styles.headerRight}>
            <View style={styles.documentTypeContainer}>
              <Text style={styles.documentType}>
                {props.type === "invoice" ? t.documentType.invoice : t.documentType.creditNote}
              </Text>
            </View>
            <Text style={styles.documentNumber}>
              {t.labels.number} {props.number}
            </Text>
            <Text style={styles.documentDate}>
              {t.labels.date} {formatDate(props.issueDate, props.locale)}
            </Text>
            {props.precedingInvoice ? (
              <Text style={styles.documentDate}>
                {t.labels.precedingInvoice} {props.precedingInvoice.number} (
                {formatDate(props.precedingInvoice.issueDate, props.locale)})
              </Text>
            ) : null}
          </View>
        </View>

        <View style={styles.partiesContainer} wrap={false}>
          <View style={styles.partyCard}>
            <Text style={styles.partyLabel}>{isElvisRental ? "Vermieter" : t.labels.seller}</Text>
            <Text style={styles.partyName}>
              {props.seller.legalName}{!isElvisRental && props.seller.legalForm ? " — " + props.seller.legalForm : ""}
            </Text>
            {renderAddressBlock(props.seller.address)}
            {props.seller.email ? <Text style={styles.partyInfo}>{props.seller.email}</Text> : null}
            {props.seller.phone ? <Text style={styles.partyInfo}>{props.seller.phone}</Text> : null}
            {!isElvisRental && props.seller.companyNumber && (
              <Text style={invoiceStyles.legalLine}>
                {sellerRegistration} : {props.seller.companyNumber}
              </Text>
            )}
            {props.seller.siret ? (
              <Text style={invoiceStyles.legalLine}>
                {t.labels.siret} : {props.seller.siret}
              </Text>
            ) : null}
            {props.seller.rcsCity ? (
              <Text style={invoiceStyles.legalLine}>
                {t.labels.rcs} {props.seller.rcsCity}
              </Text>
            ) : null}
            {props.seller.shareCapital ? (
              <Text style={invoiceStyles.legalLine}>
                {t.labels.shareCapital} :{" "}
                {formatMoney(props.seller.shareCapital, props.locale, props.currency)}
              </Text>
            ) : null}
            {props.seller.vatNumber ? (
              <Text style={invoiceStyles.legalLine}>
                {t.labels.vatNumber} : {props.seller.vatNumber}
              </Text>
            ) : null}
          </View>
          <View style={styles.partyCard}>
            <Text style={styles.partyLabel}>{t.labels.buyer}</Text>
            <Text style={styles.partyName}>{buyerName}</Text>
            {props.buyer.customerType === "business" && props.buyer.companyName ? (
              <Text style={styles.partyInfo}>
                {t.labels.contact} : {props.buyer.firstName} {props.buyer.lastName}
              </Text>
            ) : null}
            {renderAddressBlock(props.buyer.address)}
            <Text style={styles.partyInfo}>{props.buyer.email}</Text>
            {props.buyer.phone ? <Text style={styles.partyInfo}>{props.buyer.phone}</Text> : null}
            {props.buyer.companyNumber ? (
              <Text style={invoiceStyles.legalLine}>
                {t.labels.companyNumber} : {props.buyer.companyNumber}
              </Text>
            ) : null}
            {props.buyer.vatNumber ? (
              <Text style={invoiceStyles.legalLine}>
                {t.labels.vatNumber} : {props.buyer.vatNumber}
              </Text>
            ) : null}
          </View>
        </View>

        {props.rentalPeriod && (
          <View style={rentalStyles.periodSection} wrap={false}>
            <Text style={rentalStyles.sectionTitle}>Vereinbarter Mietzeitraum</Text>
            <View style={rentalStyles.periodContainer}>
              {[
                { label: "Beginn", date: props.rentalPeriod.agreedStart, actual: props.rentalPeriod.actualStart },
                { label: "Ende", date: props.rentalPeriod.agreedEnd, actual: props.rentalPeriod.actualEnd },
              ].map(({ label, date, actual }) => (
                <View key={label} style={rentalStyles.periodCard}>
                  <View style={rentalStyles.periodContent}>
                    <Text style={rentalStyles.periodLabel}>{label}</Text>
                    <Text style={rentalStyles.periodDate}>{formatStoreDate(date, props.rentalPeriod?.timezone, "FULL_DATE", props.locale)}</Text>
                    <Text style={rentalStyles.periodTime}>{formatStoreDate(date, props.rentalPeriod?.timezone, "TIME_ONLY", props.locale)}</Text>
                    {actual && <Text style={rentalStyles.periodDeliveryInfo}>Tatsächlich: {formatRentalDate(actual, props.locale, props.rentalPeriod?.timezone)}</Text>}
                  </View>
                </View>
              ))}
            </View>
            {mileageTerms && <Text style={rentalStyles.periodDeliveryInfo}>{mileageTerms}</Text>}
          </View>
        )}

        <View style={styles.tableSection} wrap={false}>
          <View style={styles.table}>
            <View style={styles.tableHeader}>
              <Text style={[styles.tableHeaderCell, invoiceStyles.lineDescription]}>
                {t.table.description}
              </Text>
              <Text style={[styles.tableHeaderCell, invoiceStyles.lineQuantity]}>
                {t.table.quantity}
              </Text>
              <Text style={[styles.tableHeaderCell, invoiceStyles.lineMoney]}>
                {t.table.unitPriceExclTax}
              </Text>
              <Text style={[styles.tableHeaderCell, invoiceStyles.lineVat]}>{t.table.vatRate}</Text>
              <Text style={[styles.tableHeaderCell, invoiceStyles.lineMoney]}>
                {t.table.totalExclTax}
              </Text>
            </View>
            {props.lines.map((line, index) => (
              <View
                key={line.id}
                style={[styles.tableRow, index % 2 === 1 ? styles.tableRowAlt : {}]}
              >
                <Text style={[styles.tableCell, invoiceStyles.lineDescription]}>
                  {line.description}
                </Text>
                <Text style={[styles.tableCell, invoiceStyles.lineQuantity]}>{line.quantity}</Text>
                <Text style={[styles.tableCell, invoiceStyles.lineMoney]}>
                  {isRentalLine(line)
                    ? `${formatMoney((Number(line.unitPriceExclTax) / rentalDays).toFixed(2), props.locale, props.currency)}/Tag`
                    : formatMoney(line.unitPriceExclTax, props.locale, props.currency)}
                </Text>
                <Text style={[styles.tableCell, invoiceStyles.lineVat]}>{line.taxRate} %</Text>
                <Text style={[styles.tableCell, invoiceStyles.lineMoney]}>
                  {formatMoney(line.totalExclTax, props.locale, props.currency)}
                </Text>
              </View>
            ))}
          </View>

          <View style={invoiceStyles.vatTable}>
            <Text style={styles.sectionTitle}>{t.vat.title}</Text>
            <View style={styles.table}>
              <View style={styles.tableHeader}>
                <Text style={[styles.tableHeaderCell, invoiceStyles.lineVat]}>{t.vat.rate}</Text>
                <Text style={[styles.tableHeaderCell, invoiceStyles.lineMoney]}>
                  {t.vat.taxableAmount}
                </Text>
                <Text style={[styles.tableHeaderCell, invoiceStyles.lineMoney]}>
                  {t.vat.taxAmount}
                </Text>
              </View>
              {props.vatBreakdown.map((entry) => (
                <View
                  key={`${entry.taxRate}:${entry.exemptionReason ?? "standard"}`}
                  style={styles.tableRow}
                >
                  <Text style={[styles.tableCell, invoiceStyles.lineVat]}>{entry.taxRate} %</Text>
                  <Text style={[styles.tableCell, invoiceStyles.lineMoney]}>
                    {formatMoney(entry.taxableAmount, props.locale, props.currency)}
                  </Text>
                  <Text style={[styles.tableCell, invoiceStyles.lineMoney]}>
                    {formatMoney(entry.taxAmount, props.locale, props.currency)}
                  </Text>
                </View>
              ))}
            </View>
            {props.vatBreakdown.map((entry) =>
              entry.exemptionReason ? (
                <Text
                  key={`reason:${entry.taxRate}:${entry.exemptionReason}`}
                  style={invoiceStyles.vatReason}
                >
                  {entry.exemptionReason}
                </Text>
              ) : null,
            )}
          </View>

          <View style={styles.totalsContainer}>
            <View style={styles.totalsBox}>
              <View style={styles.totalRow}>
                <Text style={styles.totalLabel}>{t.totals.exclTax}</Text>
                <Text style={styles.totalValue}>
                  {formatMoney(props.totals.totalExclTax, props.locale, props.currency)}
                </Text>
              </View>
              <View style={styles.totalRow}>
                <Text style={styles.totalLabel}>{t.totals.tax}</Text>
                <Text style={styles.totalValue}>
                  {formatMoney(props.totals.totalTax, props.locale, props.currency)}
                </Text>
              </View>
              <View style={[styles.totalRow, styles.totalRowMain]}>
                <Text style={styles.totalLabelMain}>{t.totals.inclTax}</Text>
                <Text style={styles.totalValueMain}>
                  {formatMoney(props.totals.totalInclTax, props.locale, props.currency)}
                </Text>
              </View>
            </View>
          </View>
        </View>

        {props.payment && <View style={invoiceStyles.paymentBox} wrap={false}>
          <Text style={styles.sectionTitle}>{t.labels.payment}</Text>
          <View style={invoiceStyles.paymentRow}>
            <Text style={invoiceStyles.paymentLabel}>{t.labels.paymentDate}</Text>
            <Text style={invoiceStyles.paymentValue}>
              {props.payment.paidAt
                ? formatDate(props.payment.paidAt, props.locale)
                : formatDate(props.issueDate, props.locale)}
            </Text>
          </View>
          <View style={invoiceStyles.paymentRow}>
            <Text style={invoiceStyles.paymentLabel}>{t.labels.paymentMethod}</Text>
            <Text style={invoiceStyles.paymentValue}>
              {t.methods[props.payment.method] ?? props.payment.method}
            </Text>
          </View>
          <View style={invoiceStyles.paymentRow}>
            <Text style={invoiceStyles.paymentLabel}>{t.totals.inclTax}</Text>
            <Text style={invoiceStyles.paymentValue}>
              {formatMoney(props.payment.amount, props.locale, props.currency)}
            </Text>
          </View>
        </View>}

        {sellerCountry === "FR" ? (
          <View style={invoiceStyles.legalMentions} wrap={false}>
            <Text style={invoiceStyles.legalMention}>
              Pénalités de retard : taux égal à trois fois le taux d'intérêt légal, exigibles sans
              rappel.
            </Text>
            {props.processingRule === "b2b" ? (
              <Text style={invoiceStyles.legalMention}>
                Indemnité forfaitaire de 40 EUR pour frais de recouvrement due en cas de retard de
                paiement.
              </Text>
            ) : null}
            <Text style={invoiceStyles.legalMention}>Escompte pour paiement anticipé : néant.</Text>
          </View>
        ) : null}

        {/* Zahlungsangaben gehoeren auf den Beleg: der Kunde verbucht die
            Rechnung, und ohne Kontoangabe kann er nicht zahlen. Steht nach den
            Rechtshinweisen und vor der Fusszeile. */}
        {props.seller.paymentDetails ? (
          <View style={invoiceStyles.paymentDetailsBlock}>
            <Text style={invoiceStyles.paymentDetailsText}>{props.seller.paymentDetails}</Text>
          </View>
        ) : null}

        <Text style={invoiceStyles.footer} fixed>
          {props.seller.legalName} — {props.number}
        </Text>
      </Page>

      {/* Der QR-Zahlteil braucht eine eigene Seite: die Vorgabe der SIX
          verlangt genau 210 x 105 mm am unteren Blattrand, damit der Kunde
          ihn entlang der Perforation abtrennen kann. Er steht darum als
          letzte Seite, ohne Seitenrand, buendig unten.

          Fehlt der Zahlteil, entfaellt die Seite ganz -- keine leere Seite,
          keine halbe. */}
      {props.qrZahlteilDataUrl ? (
        <Page size="A4" style={invoiceStyles.qrPage}>
          <Image src={props.qrZahlteilDataUrl} style={invoiceStyles.qrZahlteil} />
        </Page>
      ) : null}
    </Document>
  );
};
