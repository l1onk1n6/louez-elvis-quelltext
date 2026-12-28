import { BaseLayout } from "./base-layout";
import { DetailRow, EmailHeading, EmailText, FooterNote } from "./components";
import { getCurrencyFormatter, getEmailTranslations, type EmailLocale } from "../i18n";

export type DepositOutcome = "released" | "captured";

interface DepositOutcomeEmailProps {
  storeName: string;
  logoUrl?: string | null;
  primaryColor?: string;
  storeAddress?: string | null;
  storeEmail?: string | null;
  storePhone?: string | null;
  customerFirstName: string;
  reservationNumber: string;
  /** What happened to the deposit. */
  outcome: DepositOutcome;
  amount: number;
  /** Only shown for a capture: why the amount was kept. */
  reason?: string | null;
  /** A card hold takes days to disappear; cash does not. */
  wasCardHold?: boolean;
  locale?: EmailLocale;
  currency?: string;
}

/**
 * What happened to the customer's deposit: released in full, or partly kept.
 *
 * Before this existed the customer heard nothing after handover -- neither
 * when the hold was released nor when money was taken from it. The second
 * case is the one that matters: a charge without notice is the kind of
 * surprise that produces a chargeback.
 */
export function DepositOutcomeEmail({
  storeName,
  logoUrl,
  primaryColor,
  storeAddress,
  storeEmail,
  storePhone,
  customerFirstName,
  reservationNumber,
  outcome,
  amount,
  reason,
  wasCardHold = true,
  locale = "de",
  currency = "CHF",
}: DepositOutcomeEmailProps) {
  const t = getEmailTranslations(locale);
  const messages = t.depositOutcome;
  const tc = t.common;
  const formatCurrency = getCurrencyFormatter(locale, currency);
  const formattedAmount = formatCurrency(amount);
  const isReleased = outcome === "released";

  const title = isReleased ? messages.releasedTitle : messages.capturedTitle;
  const body = (isReleased ? messages.releasedBody : messages.capturedBody)
    .replace("{number}", reservationNumber)
    .replace("{amount}", formattedAmount);

  return (
    <BaseLayout
      preview={title}
      storeName={storeName}
      logoUrl={logoUrl}
      primaryColor={primaryColor}
      storeAddress={storeAddress}
      storeEmail={storeEmail}
      storePhone={storePhone}
      locale={locale}
    >
      <EmailHeading>{title}</EmailHeading>

      <EmailText>{tc.greeting.replace("{name}", customerFirstName)}</EmailText>

      <EmailText>{body}</EmailText>

      <DetailRow label={messages.reservationLabel} value={`#${reservationNumber}`} />
      <DetailRow label={messages.amountLabel} value={formattedAmount} />
      {!isReleased && reason ? (
        <DetailRow label={messages.reasonLabel} value={reason} />
      ) : null}

      {isReleased && wasCardHold ? (
        <EmailText muted small>
          {messages.releasedCardNote}
        </EmailText>
      ) : null}

      {!isReleased ? <FooterNote>{messages.questionsNote}</FooterNote> : null}
    </BaseLayout>
  );
}
