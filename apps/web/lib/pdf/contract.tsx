import { ADDITIONAL_INSPECTION_PHOTO_LABEL, OPERATING_HOURS_PHOTO_LABEL } from "@/lib/reservations/inspection-evidence";
import type { Locale } from "@/i18n/config";
import type { ComponentType, PropsWithChildren } from "react";
import {
  Document as BaseDocument,
  Page as BasePage,
  Text as BaseText,
  View as BaseView,
  Image as BaseImage,
  Svg as BaseSvg,
  Path as BasePath,
} from "@react-pdf/renderer";
import { createContractStyles, INSURED_COLOR } from "./styles";
import { parseCgvHtml } from "./cgv-parser";
import { formatRentalMileageTerms } from "./mileage-terms";
import { PageNumber } from "./page-number";
import { formatStoreDate } from "@/lib/utils/store-date";
import { getConfiguredFormatLocale } from "@/lib/i18n/configured-format-locale";
import { env } from "@/env";
import type { ContractSignatureMethod } from "@louez/db";
import type { ReservationLocationSnapshot } from "@louez/types";
import type { ContractCustomerFieldLine } from "./util.contract-customer-fields";
import type { ContractItemDetailLine } from "./util.contract-item-details";
import { getContractTotalsRows, type ContractTotalsRow } from "./util.contract-totals";

// Cast react-pdf components to React types for TS/React 19 compatibility.
type PdfComponent = ComponentType<PropsWithChildren<Record<string, unknown>>>;
const Document = BaseDocument as unknown as PdfComponent;
const Page = BasePage as unknown as PdfComponent;
const Text = BaseText as unknown as PdfComponent;
const View = BaseView as unknown as PdfComponent;
const Image = BaseImage as unknown as PdfComponent;
const Svg = BaseSvg as unknown as PdfComponent;
const Path = BasePath as unknown as PdfComponent;

// Types for contract translations
export interface ContractTranslations {
  documentType: string;
  documentNumber: string;
  reservationNumber: string;
  sections: {
    rentalPeriod: string;
    rentedEquipment: string;
    payments: string;
    conditions: string;
    signatures: string;
    legalMentions: string;
    fullCgvAnnex: string;
  };
  parties: {
    landlord: string;
    customer: string;
    contact: string;
  };
  period: {
    start: string;
    end: string;
    at: string;
    delivery: string;
    pickup: string;
  };
  table: {
    designation: string;
    qty: string;
    unitPrice: string;
    total: string;
    unitIdentifiers?: string;
    insured?: string;
  };
  totals: {
    /** The lines' subtotal: no tax, before tax, tax included. */
    subtotal: string;
    subtotalHT: string;
    subtotalTTC: string;
    discount: string;
    deliveryFee: string;
    totalHT: string;
    tax: string;
    /** The tax, its rate unnamed: the amounts do not bear out a single one. */
    taxNoRate: string;
    /** The total, with no tax; tax included. */
    total: string;
    totalTTC: string;
    /** What a total given tax included includes: before tax, then the tax. */
    includedHT: string;
    includedTax: string;
    includedTaxNoRate: string;
    deposit: string;
  };
  paymentTypes: {
    rental: string;
    deposit: string;
    deposit_return: string;
    damage: string;
    deposit_hold: string;
    deposit_capture: string;
    adjustment: string;
  };
  paymentMethods: {
    stripe: string;
    twint: string;
    cash: string;
    card: string;
    transfer: string;
    check: string;
    other: string;
    /** Elvis: TWINT; fehlt der Text, steht «TWINT». */
    twint?: string;
  };
  paymentStatus: {
    completed: string;
    pending: string;
    authorized: string;
  };
  protocol: {
    returnDocumentType: string;
    returnLocationPending: string;
    electronicallySigned: string;
    termsAcceptedAt: string;
    termsNotAccepted: string;
    title: string;
    operatingHoursPickup: string;
    operatingHoursReturn: string;
    odometerPickup: string;
    odometerReturn: string;
    damageFound: string;
    damageFoundReturn: string;
    returnSignature: string;
    pickupColumn: string;
    returnColumn: string;
    notCaptured: string;
    notCapturedYet: string;
  };
  signature: {
    validated: string;
    signed: string;
    pending: string;
    landlordText: string;
    customerText: string;
    atBooking: string;
    atBookingText: string;
    inStore: string;
    signerLabel: string;
    signedOnLabel: string;
    validatedOnLabel: string;
    dateLabel: string;
    ipLabel: string;
  };
  conditions: {
    condition1: string;
    condition2: string;
    condition3: string;
    termsLink: string;
  };
  legal: {
    text1: string;
    text2: string;
    companyInfo: string;
    tvaApplicable: string;
    tvaNotApplicable: string;
  };
  footer: {
    poweredBy: string;
    generatedOn: string;
  };
}

export type SupportedLocale = Locale;

interface BillingAddress {
  useSameAsStore: boolean;
  address?: string;
  city?: string;
  postalCode?: string;
  country?: string;
}

interface Store {
  name: string;
  slug: string;
  logoUrl?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  siret?: string | null;
  tvaNumber?: string | null;
  primaryColor?: string;
  billingAddress?: BillingAddress | null;
  country?: string | null;
}

interface Customer {
  firstName: string;
  lastName: string;
  email: string;
  customerType?: "individual" | "business" | null;
  companyName?: string | null;
  /** The reservation's billing identity: a business customer's registration and VAT numbers. */
  companyNumber?: string | null;
  companyNumberScheme?: "fr_siren" | "be_bce" | null;
  vatNumber?: string | null;
  phone?: string | null;
  address?: string | null;
  city?: string | null;
  postalCode?: string | null;
  /** Custom fields flagged "show on contract", already formatted. */
  customFieldLines?: ContractCustomerFieldLine[];
}

interface ReservationItem {
  productSnapshot: {
    name: string;
    description?: string | null;
  };
  quantity: number;
  unitPrice: string;
  totalPrice: string;
  assignedUnitIdentifiers?: string[];
  /** The breakage/theft coverage of the reservation applies to this line. */
  insured?: boolean;
  /** Per-unit details flagged "show on contract", one printed line per unit. */
  detailLines?: ContractItemDetailLine[];
}

interface Payment {
  id: string;
  amount: string;
  type:
    | "rental"
    | "deposit"
    | "deposit_return"
    | "damage"
    | "deposit_hold"
    | "deposit_capture"
    | "adjustment";
  // Elvis: TWINT (Wanderung 0095/0144).
  method: "stripe" | "cash" | "card" | "transfer" | "check" | "other" | "twint";
  status: "pending" | "completed" | "failed" | "refunded" | "authorized" | "cancelled";
  paidAt?: Date | null;
  createdAt: Date;
}

interface Reservation {
  number: string;
  startDate: Date;
  endDate: Date;
  subtotalAmount: string;
  depositAmount: string;
  totalAmount: string;
  deliveryFee?: string | null;
  discountAmount?: string | null;
  dailyMileageAllowanceKm?: number;
  mileageRatePerKm?: string;
  // Tax fields
  subtotalExclTax?: string | null;
  taxAmount?: string | null;
  taxRate?: string | null;
  /** How its prices were given; read from its amounts when not recorded. */
  taxDisplayMode?: "inclusive" | "exclusive" | null;
  /** The customer's acceptance: at checkout, on the payment page, from their account or in store. */
  signedAt?: Date | null;
  /** When the contract became final, on confirmation or payment. */
  contractValidatedAt?: Date | null;
  /** "checkout" means the storefront booking itself, whose rental terms the customer accepted. */
  signatureMethod?: ContractSignatureMethod | null;
  signatureIp?: string | null;
  /** Drawn by the customer on the renter's device, when signed in store. */
  drawnSignature?: { signerName: string; image: string } | null;
  createdAt: Date;
  customer: Customer;
  items: ReservationItem[];
  payments: Payment[];
  // Delivery info
  outboundMethod?: string | null;
  returnMethod?: string | null;
  deliveryAddress?: string | null;
  deliveryCity?: string | null;
  deliveryPostalCode?: string | null;
  returnAddress?: string | null;
  returnCity?: string | null;
  returnPostalCode?: string | null;
  pickupLocationSnapshot?: ReservationLocationSnapshot | null;
  returnLocationSnapshot?: ReservationLocationSnapshot | null;
}

interface ContractDocumentProps {
  reservation: Reservation;
  store: Store;
  document: {
    number: string;
    generatedAt: Date;
  };
  locale: SupportedLocale;
  translations: ContractTranslations;
  currency?: string;
  timezone?: string;
  fullCgvHtml?: string | null;
  electronicOwnerStatement?: string | null;
  electronicOwnerSignedAt?: Date | null;
  termsAcceptedAt?: Date | null;
  isReturnCopy?: boolean;
  selfServiceProtocol?: {
    pickupOperatingHours?: string | null;
    returnOperatingHours?: string | null;
    pickupOdometerKm: number | null;
    returnOdometerKm: number | null;
    returnSignatureImage: string | null;
    damageDescription: string | null;
    returnDamageDescription: string | null;
    pickupPhotos: { caption: string; dataUrl: string }[];
    returnPhotos: { caption: string; dataUrl: string }[];
  } | null;
  /** Printed across every page: a test reservation's "TEST — sans valeur". */
  watermark?: string | null;
}

/** The styles of one totals row: its line, its label, its amount. */
interface TotalsRowStyle {
  row: object[];
  label: object;
  value: object;
}

/** The watermark's place: centred on the page, diagonal, behind nothing it hides. */
const WATERMARK_STYLE = {
  position: "absolute",
  top: 360,
  left: 0,
  right: 0,
  textAlign: "center",
  fontSize: 54,
  lineHeight: 1,
  color: "#d64545",
  opacity: 0.18,
  transform: "rotate(-30deg)",
} as const;

// Currency formatting based on locale and currency
function formatCurrencyValue(
  amount: number | string,
  locale: SupportedLocale,
  currency: string = "CHF",
): string {
  const num = typeof amount === "string" ? parseFloat(amount) : amount;

  return new Intl.NumberFormat(getConfiguredFormatLocale(locale).intl, {
    style: "currency",
    currency: currency,
  })
    .format(num)
    .replace(/\u00A0/g, " ")
    .replace(/\u202F/g, " ");
}

/** The register a business customer's number belongs to; unknown without a country. */
const COMPANY_NUMBER_LABELS = { fr_siren: "SIREN", be_bce: "BCE", unknown: "SIREN / BCE" };

function capitalize(str: string): string {
  return str.charAt(0).toUpperCase() + str.slice(1);
}

const ELVIS_RENTAL_TERMS = {
  liability:
    "Der Mieter ist verpflichtet, das Fahrzeug bei der Übernahme auf Schäden sowie technische und mechanische Mängel zu kontrollieren. Der Mieter haftet für alle von ihm verursachten Schäden am Fahrzeug und am Zubehör. Reparaturen werden durch den Vermieter bei einer Werkstatt in Auftrag gegeben und dem Mieter in Rechnung gestellt. Beim Aufleuchten einer Warnlampe darf der Mieter nicht selbstständig Massnahmen ergreifen, sondern muss den Vermieter anrufen. Der Vermieter ist Eigentümer des Mietwagens und darf das Fahrzeug bei nicht eingehaltenen Zahlungen zurückholen.",
  liabilityItems: [
    "Die Selbsthaftung beträgt CHF 2'000.",
    "Das Rauchen ist in den Fahrzeugen verboten.",
    "Bei eingehenden Bussen werden der Polizei die Personalien des Mieters ausgehändigt.",
    "In einigen Fahrzeugen sind GPS-Tracker eingebaut.",
  ],
  use:
    "Der Einsatz des Mietfahrzeuges darf dem öffentlichen Ruf des Vermieters nicht schaden und dem Zweck des Vermieters nicht entgegenwirken.",
  useItems: ["Bei starker Verschmutzung ist das Mietfahrzeug zu reinigen."],
  costItems: ["Angefangene Stunden werden berechnet.", "Sonstige Vereinbarungen: keine."],
} as const;

const SELF_SERVICE_PHOTO_LABELS = [
  "Fahrzeug von vorne",
  "Beifahrerseite",
  "Heck",
  "Fahrerseite",
  "Tachostand",
] as const;

export function ContractDocument({
  reservation,
  store,
  document: doc,
  locale,
  translations: t,
  currency = "CHF",
  timezone,
  electronicOwnerStatement,
  electronicOwnerSignedAt,
  selfServiceProtocol,
  termsAcceptedAt,
  isReturnCopy,
  fullCgvHtml,
  watermark,
}: ContractDocumentProps) {
  const primaryColor = store.primaryColor || "#0066FF";
  const styles = createContractStyles(primaryColor, locale);
  const cgvBlocks = parseCgvHtml(fullCgvHtml);
  const isBusinessCustomer =
    reservation.customer.customerType === "business" && Boolean(reservation.customer.companyName);
  const mileageTerms = formatRentalMileageTerms(reservation, locale, currency);

  // Create a currency formatter for this document
  const formatCurrency = (amount: number | string) => formatCurrencyValue(amount, locale, currency);

  // Date formatting helpers using store timezone
  const formatFullDate = (date: Date) => formatStoreDate(date, timezone, "FULL_DATE", locale);
  const formatTime = (date: Date) => formatStoreDate(date, timezone, "TIME_ONLY", locale);
  const formatDateTimePrecise = (date: Date) =>
    formatStoreDate(date, timezone, "PRECISE_DATETIME", locale);
  const formatShortDate = (date: Date) => formatStoreDate(date, timezone, "SHORT_DATE", locale);
  const formatDateOnly = (date: Date) => formatStoreDate(date, timezone, "MEDIUM_DATE", locale);

  const totalsRows = getContractTotalsRows(
    reservation,
    t.totals,
    getConfiguredFormatLocale(locale).intl,
  );
  // The total stands out; what it includes reads quieter beneath it; the deposit, apart.
  const plainTotal = { row: [styles.totalRow], label: styles.totalLabel, value: styles.totalValue };
  const includedTotal = {
    row: [styles.totalRow, styles.totalRowIncluded],
    label: styles.totalLabelIncluded,
    value: styles.totalValueIncluded,
  };
  const totalsRowStyles: Record<ContractTotalsRow["kind"], TotalsRowStyle> = {
    itemsSubtotal: plainTotal,
    discount: plainTotal,
    deliveryFee: plainTotal,
    totalExclTax: { ...plainTotal, row: [styles.totalRow, styles.totalRowMain] },
    tax: plainTotal,
    total: {
      row: [styles.totalRow, styles.totalRowMain],
      label: styles.totalLabelMain,
      value: styles.totalValueMain,
    },
    includedExclTax: includedTotal,
    includedTax: includedTotal,
    deposit: {
      row: [styles.totalRow, styles.depositRow, styles.totalRowLast],
      label: styles.depositLabel,
      value: styles.depositValue,
    },
  };

  const customerSignature = !reservation.signedAt
    ? "pending"
    : reservation.signatureMethod === "checkout"
      ? "atBooking"
      : reservation.signatureMethod === "in_store"
        ? "inStore"
        : "signed";
  // Elvis: der volle AGB-Anhang liest dieselben Bloecke.
  const cgvAnnexBlocks = cgvBlocks;

  return (
    <Document>
      <Page size="A4" style={styles.page} wrap>
        {watermark ? (
          <Text style={WATERMARK_STYLE} fixed>
            {watermark}
          </Text>
        ) : null}
        {/* Header */}
        <View style={styles.header}>
          <View style={styles.logoContainer}>
            {store.logoUrl ? (
              <Image src={store.logoUrl} style={styles.logo} />
            ) : (
              <Text style={styles.storeName}>{store.name}</Text>
            )}
          </View>
          <View style={styles.headerRight}>
            <View style={styles.documentTypeContainer}>
              <Text style={styles.documentType}>{isReturnCopy ? t.protocol.returnDocumentType : t.documentType}</Text>
            </View>
            <View style={styles.documentInfo}>
              <Text style={styles.documentDate}>
                Reservierung #{reservation.number}
              </Text>
              <Text style={styles.documentDate}>{capitalize(formatDateOnly(doc.generatedAt))}</Text>
            </View>
          </View>
        </View>

        {/* Parties */}
        <View style={styles.partiesContainer} wrap={false}>
          {/* Landlord */}
          <View style={styles.partyCard}>
            <Text style={styles.partyLabel}>{t.parties.landlord}</Text>
            <Text style={styles.partyName}>{store.name}</Text>
            {/* Use billing address if different, otherwise use store address */}
            {store.billingAddress && !store.billingAddress.useSameAsStore ? (
              <>
                {store.billingAddress.address && (
                  <Text style={styles.partyInfo}>{store.billingAddress.address}</Text>
                )}
                {(store.billingAddress.postalCode || store.billingAddress.city) && (
                  <Text style={styles.partyInfo}>
                    {store.billingAddress.postalCode} {store.billingAddress.city}
                  </Text>
                )}
              </>
            ) : (
              store.address && <Text style={styles.partyInfo}>{store.address}</Text>
            )}
            {store.phone && <Text style={styles.partyInfo}>{store.phone}</Text>}
            {store.email && <Text style={styles.partyInfo}>{store.email}</Text>}
            {store.siret && <Text style={styles.partyLegal}>SIRET : {store.siret}</Text>}
            {store.tvaNumber && <Text style={styles.partyLegal}>{store.tvaNumber}</Text>}
          </View>

          {/* Customer */}
          <View style={styles.partyCard}>
            <Text style={styles.partyLabel}>{t.parties.customer}</Text>
            {isBusinessCustomer ? (
              <>
                <Text style={styles.partyName}>{reservation.customer.companyName}</Text>
                <Text style={styles.partyInfo}>
                  {t.parties.contact}: {reservation.customer.firstName}{" "}
                  {reservation.customer.lastName}
                </Text>
              </>
            ) : (
              <Text style={styles.partyName}>
                {reservation.customer.firstName} {reservation.customer.lastName}
              </Text>
            )}
            <Text style={styles.partyInfo}>{reservation.customer.email}</Text>
            {reservation.customer.phone && (
              <Text style={styles.partyInfo}>{reservation.customer.phone}</Text>
            )}
            {reservation.customer.address && (
              <Text style={styles.partyInfo}>{reservation.customer.address}</Text>
            )}
            {reservation.customer.city && reservation.customer.postalCode && (
              <Text style={styles.partyInfo}>
                {reservation.customer.postalCode} {reservation.customer.city}
              </Text>
            )}
            {/* Registry acronyms, as the landlord's SIRET and VAT lines above. */}
            {isBusinessCustomer && reservation.customer.companyNumber && (
              <Text style={styles.partyLegal}>
                {COMPANY_NUMBER_LABELS[reservation.customer.companyNumberScheme ?? "unknown"]} :{" "}
                {reservation.customer.companyNumber}
              </Text>
            )}
            {isBusinessCustomer && reservation.customer.vatNumber && (
              <Text style={styles.partyLegal}>N° TVA : {reservation.customer.vatNumber}</Text>
            )}
            {reservation.customer.customFieldLines?.map((line) => (
              <Text key={line.id} style={styles.partyLegal}>
                {line.value === null ? line.label : `${line.label} : ${line.value}`}
              </Text>
            ))}
          </View>
        </View>

        {/* Rental Period */}
        <View style={styles.periodSection} wrap={false}>
          <Text style={styles.sectionTitle}>{t.sections.rentalPeriod}</Text>
          <View style={styles.periodContainer}>
            <View style={styles.periodCard}>
              <View style={styles.periodContent}>
                <Text style={styles.periodLabel}>{t.period.start}</Text>
                <Text style={styles.periodDate}>
                  {capitalize(formatFullDate(reservation.startDate))}
                </Text>
                <Text style={styles.periodTime}>
                  {t.period.at} {formatTime(reservation.startDate)}
                </Text>
                {reservation.outboundMethod === "address" && reservation.deliveryAddress ? (
                  <Text style={styles.periodDeliveryInfo}>
                    {t.period.delivery} : {reservation.deliveryAddress}
                    {reservation.deliveryCity && `, ${reservation.deliveryCity}`}
                    {reservation.deliveryPostalCode && ` ${reservation.deliveryPostalCode}`}
                  </Text>
                ) : reservation.pickupLocationSnapshot || !selfServiceProtocol ? (
                  <Text style={styles.periodDeliveryInfo}>
                    {reservation.pickupLocationSnapshot
                      ? `${reservation.pickupLocationSnapshot.name} : ${reservation.pickupLocationSnapshot.address ?? ""}`
                      : t.period.pickup}
                  </Text>
                ) : null /* Selbstmiete ohne eingetragenen Abholort: keine Zeile (v2.3.1-elvis.12) */}
              </View>
            </View>
            <View style={styles.periodCard}>
              <View style={styles.periodContent}>
                <Text style={styles.periodLabel}>{t.period.end}</Text>
                <Text style={styles.periodDate}>
                  {capitalize(formatFullDate(reservation.endDate))}
                </Text>
                <Text style={styles.periodTime}>
                  {t.period.at} {formatTime(reservation.endDate)}
                </Text>
                {reservation.returnMethod === "address" && reservation.returnAddress ? (
                  <Text style={styles.periodDeliveryInfo}>
                    {t.period.delivery} : {reservation.returnAddress}
                    {reservation.returnCity && `, ${reservation.returnCity}`}
                    {reservation.returnPostalCode && ` ${reservation.returnPostalCode}`}
                  </Text>
                ) : (
                  <Text style={styles.periodDeliveryInfo}>
                    {reservation.returnLocationSnapshot
                      ? `${reservation.returnLocationSnapshot.name} : ${reservation.returnLocationSnapshot.address ?? ""}`
                      : t.protocol.returnLocationPending}
                  </Text>
                )}
              </View>
            </View>
          </View>
          {mileageTerms && (
            <Text
              style={
                // Elvis (kilometer, vor Livegang): «unbegrenzt» deutlich, nicht im Kleingedruckten.
                reservation.dailyMileageAllowanceKm === 0
                  ? [styles.periodDeliveryInfo, { fontSize: 10, fontWeight: 700, color: "#000000" }]
                  : styles.periodDeliveryInfo
              }
            >
              {mileageTerms}
            </Text>
          )}
        </View>

        {/* Equipment Table */}
        <View style={styles.tableSection} wrap={false}>
          <Text style={styles.sectionTitle}>{t.sections.rentedEquipment}</Text>
          <View style={styles.table}>
            <View style={styles.tableHeader}>
              <Text style={[styles.tableHeaderCell, styles.tableCellName]}>
                {t.table.designation}
              </Text>
              <Text style={[styles.tableHeaderCell, styles.tableCellQty]}>{t.table.qty}</Text>
              <Text style={[styles.tableHeaderCell, styles.tableCellPrice]}>
                {t.table.unitPrice}
              </Text>
              <Text style={[styles.tableHeaderCell, styles.tableCellTotal]}>{t.table.total}</Text>
            </View>
            {reservation.items.map((item, index) => (
              <View
                key={index}
                style={[
                  styles.tableRow,
                  index % 2 === 1 ? styles.tableRowAlt : {},
                  index === reservation.items.length - 1 ? styles.tableRowLast : {},
                ]}
              >
                <View style={[styles.tableCell, styles.tableCellName]}>
                  <Text>{item.productSnapshot.name}</Text>
                  {item.assignedUnitIdentifiers && item.assignedUnitIdentifiers.length > 0 && (
                    <Text style={styles.unitIdentifiers}>
                      {t.table.unitIdentifiers
                        ? t.table.unitIdentifiers.replace(
                            "{identifiers}",
                            item.assignedUnitIdentifiers.join(", "),
                          )
                        : `Identifiers: ${item.assignedUnitIdentifiers.join(", ")}`}
                    </Text>
                  )}
                  {item.insured && (
                    <View style={styles.insuredRow}>
                      <Svg width={8} height={8} viewBox="0 0 24 24">
                        <Path
                          d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"
                          fill="none"
                          stroke={INSURED_COLOR}
                          strokeWidth={2.5}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                        <Path
                          d="m9 12 2 2 4-4"
                          fill="none"
                          stroke={INSURED_COLOR}
                          strokeWidth={2.5}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </Svg>
                      <Text style={styles.insuredText}>
                        {t.table.insured ?? "Covered by breakage/theft coverage"}
                      </Text>
                    </View>
                  )}
                  {item.detailLines?.map((line) => (
                    <Text key={line.id} style={styles.unitIdentifiers}>
                      {line.text}
                    </Text>
                  ))}
                </View>
                <Text style={[styles.tableCell, styles.tableCellQty]}>{item.quantity}</Text>
                <Text style={[styles.tableCell, styles.tableCellPrice]}>
                  {formatCurrency(item.unitPrice)}/Tag
                </Text>
                <Text style={[styles.tableCell, styles.tableCellTotal]}>
                  {formatCurrency(item.totalPrice)}
                </Text>
              </View>
            ))}
          </View>

          {/* Totals */}
          <View style={styles.totalsContainer}>
            <View style={styles.totalsBox}>
              {totalsRows.map((row) => (
                <View key={row.kind} style={totalsRowStyles[row.kind].row}>
                  <Text style={totalsRowStyles[row.kind].label}>{row.label}</Text>
                  <Text style={totalsRowStyles[row.kind].value}>{formatCurrency(row.amount)}</Text>
                </View>
              ))}
            </View>
          </View>
        </View>

        {/* Payments Section */}
        {reservation.payments.length > 0 && (
          <View style={styles.paymentsSection} wrap={false}>
            <Text style={styles.sectionTitle}>{t.sections.payments}</Text>
            <View style={styles.paymentsList}>
              {reservation.payments.map((payment, index) => (
                <View
                  key={payment.id}
                  style={[
                    styles.paymentRow,
                    index === reservation.payments.length - 1 ? styles.paymentRowLast : {},
                  ]}
                >
                  <View style={styles.paymentDetails}>
                    <Text style={styles.paymentType}>
                      {t.paymentTypes[payment.type] || payment.type}
                    </Text>
                    <Text style={styles.paymentMethod}>
                      {t.paymentMethods[payment.method] ||
                        (payment.method === "twint" ? "TWINT" : payment.method)}
                    </Text>
                  </View>
                  <Text style={styles.paymentDate}>
                    {payment.paidAt
                      ? formatShortDate(payment.paidAt)
                      : formatShortDate(payment.createdAt)}
                  </Text>
                  <Text
                    style={[
                      styles.paymentStatus,
                      payment.status === "completed"
                        ? styles.paymentStatusCompleted
                        : styles.paymentStatusPending,
                    ]}
                  >
                    {payment.status === "completed"
                      ? t.paymentStatus.completed
                      : payment.status === "authorized"
                        ? t.paymentStatus.authorized
                        : t.paymentStatus.pending}
                  </Text>
                  <Text
                    style={[
                      styles.paymentAmount,
                      payment.status !== "completed" ? styles.paymentAmountPending : {},
                    ]}
                  >
                    {payment.type === "deposit_return" ? "-" : ""}
                    {formatCurrency(payment.amount)}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        )}

        {/* Signatures */}
        <View style={styles.signaturesSection} wrap={false}>
          <Text style={styles.sectionTitle}>{t.sections.signatures}</Text>
          <View style={styles.signaturesContainer}>
            {/* Landlord Signature */}
            <View style={styles.signatureBox}>
              <View style={styles.signatureHeader}>
                <Text style={styles.signatureTitle}>{t.parties.landlord}</Text>
                <Text
                  style={
                    electronicOwnerSignedAt ? styles.signatureStatusText : styles.signatureStatusPendingText
                  }
                >
                  {electronicOwnerSignedAt ? t.protocol.electronicallySigned : t.signature.pending}
                </Text>
              </View>
              <View style={styles.signatureContent}>
                <Text style={styles.signatureText}>{electronicOwnerStatement || t.signature.landlordText}</Text>
                {electronicOwnerStatement && <View style={styles.signatureNameArea}><Text style={styles.signatureName}>Elvis Balic</Text></View>}
                <View style={styles.signatureLine} />
                <View style={styles.signatureDateRow}>
                  <Text style={styles.signatureDateLabel}>{t.signature.dateLabel}</Text>
                  <Text style={styles.signatureDate}>
                    {electronicOwnerSignedAt ? formatDateTimePrecise(electronicOwnerSignedAt) : ""}
                  </Text>
                </View>
              </View>
            </View>

            {/*
              Only the customer signs: by accepting the rental terms at checkout, on the payment
              page, from their account, or by drawing a signature on the renter's device. Until
              then the contract waits for them, validated or not.
            */}
            <View style={styles.signatureBox}>
              <View style={styles.signatureHeader}>
                <Text style={styles.signatureTitle}>{t.parties.customer}</Text>
                <Text
                  style={
                    customerSignature === "pending"
                      ? styles.signatureStatusPendingText
                      : styles.signatureStatusText
                  }
                >
                  {customerSignature === "atBooking"
                    ? t.signature.atBooking
                    : customerSignature === "inStore"
                      ? t.signature.inStore
                      : customerSignature === "signed"
                        ? t.signature.signed
                        : t.signature.pending}
                </Text>
              </View>
              <View style={styles.signatureContent}>
                <Text style={styles.signatureText}>
                  {customerSignature === "atBooking"
                    ? t.signature.atBookingText
                    : t.signature.customerText}
                </Text>
                {customerSignature === "atBooking" ? (
                  <>
                    <View style={styles.signatureDateRow}>
                      <Text style={styles.signatureDateLabel}>{t.signature.signedOnLabel}</Text>
                      <Text style={styles.signatureDate}>
                        {formatDateTimePrecise(reservation.signedAt ?? reservation.createdAt)}
                      </Text>
                    </View>
                    {reservation.contractValidatedAt && (
                      <View style={styles.signatureDateRow}>
                        <Text style={styles.signatureDateLabel}>
                          {t.signature.validatedOnLabel}
                        </Text>
                        <Text style={styles.signatureDate}>
                          {formatDateTimePrecise(reservation.contractValidatedAt)}
                        </Text>
                      </View>
                    )}
                  </>
                ) : (
                  reservation.signedAt && (
                    <View style={styles.signatureDateRow}>
                      <Text style={styles.signatureDateLabel}>{t.signature.dateLabel}</Text>
                      <Text style={styles.signatureDate}>
                        {formatDateTimePrecise(reservation.signedAt)}
                      </Text>
                    </View>
                  )
                )}
                {/* Elvis (selbstmiete): auch die bei der Abholung gezeichnete Unterschrift. */}
                {reservation.drawnSignature && (
                  <>
                    <View style={styles.signatureDateRow}>
                      <Text style={styles.signatureDateLabel}>{t.signature.signerLabel}</Text>
                      <Text style={styles.signatureDate}>
                        {reservation.drawnSignature.signerName}
                      </Text>
                    </View>
                    <Image src={reservation.drawnSignature.image} style={styles.signatureImage} />
                  </>
                )}
                {/* In store, the address is the renter's own: the drawn signature stands instead. */}
                {(customerSignature === "atBooking" || customerSignature === "signed") &&
                  reservation.signatureIp && (
                    <Text style={styles.signatureIp}>
                      {t.signature.ipLabel} {reservation.signatureIp}
                    </Text>
                  )}
              </View>
            </View>
          </View>
        </View>

        {/* Conditions */}
        <View break style={styles.conditionsSection}>
          <Text style={styles.sectionTitle}>{t.sections.conditions}</Text>
          <View style={styles.conditionsList}>
            <Text style={styles.conditionHeading}>Haftung</Text>
            <Text style={styles.conditionParagraph}>{ELVIS_RENTAL_TERMS.liability}</Text>
            {ELVIS_RENTAL_TERMS.liabilityItems.map((condition) => (
              <View key={condition} style={styles.conditionItem}>
                <View style={styles.conditionBullet} />
                <Text style={styles.conditionText}>{condition}</Text>
              </View>
            ))}
            <Text style={styles.conditionHeading}>Einsatz des Mietfahrzeuges</Text>
            <Text style={styles.conditionParagraph}>{ELVIS_RENTAL_TERMS.use}</Text>
            {ELVIS_RENTAL_TERMS.useItems.map((condition) => (
              <View key={condition} style={styles.conditionItem}>
                <View style={styles.conditionBullet} />
                <Text style={styles.conditionText}>{condition}</Text>
              </View>
            ))}
            <Text style={styles.conditionHeading}>Kosten</Text>
            {ELVIS_RENTAL_TERMS.costItems.map((condition) => (
              <View key={condition} style={styles.conditionItem}>
                <View style={styles.conditionBullet} />
                <Text style={styles.conditionText}>{condition}</Text>
              </View>
            ))}
            <View style={styles.conditionConfirmation}>
              <View style={styles.conditionConfirmationRow}>
                <View style={styles.conditionCheckbox}>
                  {termsAcceptedAt ? <Svg width={11} height={11} viewBox="0 0 24 24"><Path d="m5 12 4 4L19 6" fill="none" stroke="#15803d" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" /></Svg> : null}
                </View>
                <Text style={styles.conditionConfirmationText}>
                  {termsAcceptedAt
                    ? t.protocol.termsAcceptedAt.replace("{date}", formatDateTimePrecise(termsAcceptedAt))
                    : t.protocol.termsNotAccepted}
                </Text>
              </View>
            </View>
          </View>
        </View>

        {selfServiceProtocol && (
          <View style={{ marginTop: 16 }}>
            <Text style={styles.sectionTitle}>{t.protocol.title}</Text>
            {selfServiceProtocol.pickupOperatingHours != null ? (
              <>
                <Text style={styles.legalText}>{t.protocol.operatingHoursPickup.replace("{value}", Number(selfServiceProtocol.pickupOperatingHours).toLocaleString("de-CH"))}</Text>
                {selfServiceProtocol.returnOperatingHours != null && <Text style={styles.legalText}>{t.protocol.operatingHoursReturn.replace("{value}", Number(selfServiceProtocol.returnOperatingHours).toLocaleString("de-CH"))}</Text>}
              </>
            ) : selfServiceProtocol.pickupOdometerKm !== null ? (
              <>
                <Text style={styles.legalText}>{t.protocol.odometerPickup.replace("{value}", String(selfServiceProtocol.pickupOdometerKm ?? "—"))}</Text>
                {selfServiceProtocol.returnOdometerKm !== null && <Text style={styles.legalText}>{t.protocol.odometerReturn.replace("{value}", String(selfServiceProtocol.returnOdometerKm))}</Text>}
              </>
            ) : null}
            {selfServiceProtocol.damageDescription && <Text style={styles.legalText}>{t.protocol.damageFound.replace("{text}", selfServiceProtocol.damageDescription)}</Text>}
            {selfServiceProtocol.returnDamageDescription && <Text style={styles.legalText}>{t.protocol.damageFoundReturn.replace("{text}", selfServiceProtocol.returnDamageDescription)}</Text>}
            {selfServiceProtocol.returnSignatureImage && <View style={{ marginTop: 8 }}><Text style={styles.legalText}>{t.protocol.returnSignature}</Text><Image src={selfServiceProtocol.returnSignatureImage} style={{ width: 116, height: 38, objectFit: "contain" }} /></View>}
            {(selfServiceProtocol.pickupPhotos.length > 0 || (selfServiceProtocol.pickupOdometerKm === null && selfServiceProtocol.returnPhotos.length > 0)) && <View style={{ marginTop: 10 }}>
              <View style={{ flexDirection: "row", gap: 10, marginBottom: 5 }}>
                <Text style={[styles.legalText, { width: 235, fontWeight: 700 }]}>{t.protocol.pickupColumn}</Text>
                <Text style={[styles.legalText, { width: 235, fontWeight: 700 }]}>{t.protocol.returnColumn}</Text>
              </View>
              {(selfServiceProtocol.pickupOdometerKm === null
                ? [
                    ...(selfServiceProtocol.pickupOperatingHours != null ? [OPERATING_HOURS_PHOTO_LABEL] : []),
                    ...Array<string>(Math.max(
                      selfServiceProtocol.pickupPhotos.filter((photo) => photo.caption === ADDITIONAL_INSPECTION_PHOTO_LABEL).length,
                      selfServiceProtocol.returnPhotos.filter((photo) => photo.caption === ADDITIONAL_INSPECTION_PHOTO_LABEL).length,
                    )).fill(ADDITIONAL_INSPECTION_PHOTO_LABEL),
                  ]
                : SELF_SERVICE_PHOTO_LABELS
              ).map((label, index) => {
                const photoIndex = label === ADDITIONAL_INSPECTION_PHOTO_LABEL ? index - (selfServiceProtocol.pickupOperatingHours != null ? 1 : 0) : 0;
                const pickupPhoto = selfServiceProtocol.pickupPhotos.filter((photo) => photo.caption === label)[photoIndex];
                const returnPhoto = selfServiceProtocol.returnPhotos.filter((photo) => photo.caption === label)[photoIndex];
                return <View key={label + index} wrap={false} style={{ flexDirection: "row", gap: 10, marginBottom: 10 }}>
                  <View style={{ width: 235 }}>
                    <Text style={styles.legalText}>{label}</Text>
                    {pickupPhoto ? <Image src={pickupPhoto.dataUrl} style={{ width: 235, height: 150, objectFit: "cover" }} /> : <Text style={styles.legalText}>{t.protocol.notCaptured}</Text>}
                  </View>
                  <View style={{ width: 235 }}>
                    <Text style={styles.legalText}>{label}</Text>
                    {returnPhoto ? <Image src={returnPhoto.dataUrl} style={{ width: 235, height: 150, objectFit: "cover" }} /> : <Text style={styles.legalText}>{t.protocol.notCapturedYet}</Text>}
                  </View>
                </View>;
              })}
            </View>}
          </View>
        )}

        {/* Full rental terms, printed as an annex when the store opted in */}
        {cgvAnnexBlocks.length > 0 && (
          <View break style={styles.cgvAnnexSection}>
            <Text style={styles.cgvAnnexTitle}>{t.sections.fullCgvAnnex}</Text>
            {cgvAnnexBlocks.map((block, index) => {
              if (block.type === "heading") {
                return (
                  <Text
                    key={index}
                    style={
                      block.level === 1
                        ? styles.cgvAnnexHeading1
                        : block.level === 2
                          ? styles.cgvAnnexHeading2
                          : styles.cgvAnnexHeading3
                    }
                  >
                    {block.text}
                  </Text>
                );
              }

              if (block.type === "list") {
                return (
                  <View key={index} style={styles.cgvAnnexList}>
                    {block.items.map((item, itemIndex) => (
                      <View key={itemIndex} style={styles.cgvAnnexListItem}>
                        <Text style={styles.cgvAnnexListMarker}>
                          {block.ordered ? `${itemIndex + 1}.` : "•"}
                        </Text>
                        <Text style={styles.cgvAnnexListText}>{item}</Text>
                      </View>
                    ))}
                  </View>
                );
              }

              return (
                <Text key={index} style={styles.cgvAnnexParagraph}>
                  {block.text}
                </Text>
              );
            })}
          </View>
        )}

        {/* Footer */}
        <View style={styles.footer} fixed>
          <View style={styles.footerContent}>
            <Text style={styles.footerLeft}>
              {store.name} {store.address ? `• ${store.address}` : ""}
            </Text>
            <Text style={styles.footerRight}>
              {t.footer.generatedOn.replace("{date}", formatDateOnly(doc.generatedAt))}
            </Text>
          </View>
        </View>

        {/* Page Number */}
        <PageNumber
          style={styles.pageNumber}
          textStyle={styles.pageNumberText}
          format={({ pageNumber, totalPages }) =>
            totalPages > 1 ? `Page ${pageNumber}/${totalPages}` : null
          }
          fixed
        />
      </Page>
    </Document>
  );
}
