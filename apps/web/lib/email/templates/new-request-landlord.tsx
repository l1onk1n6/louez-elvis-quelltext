import { Section, Text } from "@react-email/components";
import { BaseLayoutSimple } from "./base-layout-simple";
import { LOUEZ_BRAND_COLOR } from "./components/theme";
import {
  CtaButton,
  DetailRow,
  EmailHeading,
  EmailText,
  FooterNote,
  stripLabelColon,
  styles,
} from "./components";
import {
  getEmailTranslations,
  getDateFormatPatterns,
  getCurrencyFormatter,
  type EmailLocale,
} from "../i18n";
import { formatEmailDateInStoreTimezone } from "../date-time";

interface NewRequestLandlordEmailProps {
  storeName: string;
  customerFirstName: string;
  customerLastName: string;
  customerEmail: string;
  reservationNumber: string;
  startDate: Date;
  endDate: Date;
  total: number;
  customerNotes?: string | null;
  /** How the customer intends to pay; absent keeps the row out. */
  rentPaymentMethod?: "online" | "cash" | null;
  depositPaymentMethod?: "card" | "cash" | null;
  dashboardUrl: string;
  locale?: EmailLocale;
  currency?: string;
  storeTimezone?: string | null;
  storeCountryCode?: string | null;
}

export function NewRequestLandlordEmail({
  storeName,
  customerFirstName,
  customerLastName,
  customerEmail,
  reservationNumber,
  startDate,
  endDate,
  total,
  customerNotes,
  rentPaymentMethod,
  depositPaymentMethod,
  dashboardUrl,
  locale = "fr",
  currency = "CHF",
  storeTimezone,
  storeCountryCode,
}: NewRequestLandlordEmailProps) {
  const t = getEmailTranslations(locale);
  const messages = t.newRequestLandlord;
  const datePatterns = getDateFormatPatterns(locale);
  const formatCurrency = getCurrencyFormatter(locale, currency);
  const trimmedNotes = customerNotes?.trim();
  // Elvis (barzahlung, elvis.13): spelled out because it decides what happens at the counter --
  // a cash rental is money still to collect, and a cash deposit is not covered by a card.
  const paymentLine = rentPaymentMethod
    ? [
        rentPaymentMethod === "cash" ? messages.paymentCash : messages.paymentOnline,
        depositPaymentMethod === "cash" ? messages.depositCash : messages.depositCard,
      ].join(" · ")
    : null;
  const formatDate = (date: Date) =>
    formatEmailDateInStoreTimezone(
      date,
      locale,
      datePatterns.short,
      storeTimezone,
      storeCountryCode,
    );

  return (
    <BaseLayoutSimple
      preview={messages.subject.replace("{number}", reservationNumber)}
      locale={locale}
    >
      <EmailHeading>{messages.title}</EmailHeading>

      <EmailText>{messages.body.replace("{storeName}", storeName)}</EmailText>

      <Section style={styles.card}>
        <DetailRow
          label={stripLabelColon(messages.customer)}
          value={`${customerFirstName} ${customerLastName}`}
        />
        <DetailRow label={stripLabelColon(messages.email)} value={customerEmail} />
        <DetailRow
          label={stripLabelColon(messages.period)}
          value={`${formatDate(startDate)} – ${formatDate(endDate)}`}
        />
        <DetailRow label={stripLabelColon(messages.amount)} value={formatCurrency(total)} />
        {paymentLine ? (
          <DetailRow label={stripLabelColon(messages.payment)} value={paymentLine} />
        ) : null}
      </Section>

      {trimmedNotes && (
        <Section style={styles.card}>
          <Text style={{ ...styles.label, margin: "0 0 8px 0" }}>{messages.notes}</Text>
          <Text style={notesText}>{trimmedNotes}</Text>
        </Section>
      )}

      <CtaButton
        href={dashboardUrl}
        label={messages.viewRequest}
        primaryColor={LOUEZ_BRAND_COLOR}
      />

      <FooterNote>{messages.connectToManage}</FooterNote>
    </BaseLayoutSimple>
  );
}

const notesText = {
  ...styles.paragraph,
  margin: "0",
  whiteSpace: "pre-wrap" as const,
};

export default NewRequestLandlordEmail;
