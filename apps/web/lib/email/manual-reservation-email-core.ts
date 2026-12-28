import { render } from "@react-email/render";
import type { EmailCustomContent } from "@louez/types";

import {
  composeContractEmail,
  composeCustomMessageEmail,
  composeInstantAccessEmail,
  composeManualPaymentRequestEmail,
  composePaymentConfirmationEmail,
  composeReminderPickupEmail,
  composeReminderReturnEmail,
  composeReservationConfirmationEmail,
  type ComposeCustomer,
  type ComposeStore,
} from "./compose";
import { getLocaleFromCountry, resolveReservationEmailLocale } from "./i18n";
import type { ReservationEmailPlacesSource } from "./templates/components/util.reservation-email-places";
import { toReservationEmailPlacesSource } from "./util.reservation-email-details";

export {
  selectPaymentForConfirmation,
  type ConfirmablePayment,
} from "./confirmable-payment";

/**
 * The emails a store owner sends by hand from a reservation. This module is
 * isomorphic — the dashboard preview renders it in the browser and the send
 * action renders it on the server — so what is previewed is by construction
 * what is sent. Anything server-only (db, env, token minting, cid logos) stays
 * with the callers and comes in through the context/options.
 */
export const MANUAL_RESERVATION_EMAIL_TEMPLATE_IDS = [
  "contract",
  "payment_request",
  "reminder_pickup",
  "reminder_return",
  "access_link",
  "custom",
  "reservation_confirmation",
  "payment_confirmation",
] as const;

export type ManualReservationEmailTemplateId =
  (typeof MANUAL_RESERVATION_EMAIL_TEMPLATE_IDS)[number];

export interface ManualReservationEmailPayload {
  templateId: string;
  customSubject?: string;
  customMessage?: string;
}

/**
 * Everything the manual emails need, as plain serializable values so it can
 * cross the network once and feed the client-side preview. Dates travel as ISO
 * strings; the builder normalizes them back.
 */
export interface ManualEmailRenderContext {
  store: ComposeStore;
  customer: ComposeCustomer;
  /** With where its legs happen (`toReservationEmailPlacesSource`), for the reminders. */
  reservation: ReservationEmailPlacesSource & {
    id: string;
    number: string;
    startDate: string;
    endDate: string;
    totalAmount: string;
    depositAmount: string;
    /** Frozen at creation; null or absent for a reservation older than its own currency. */
    currency?: string | null;
    items: { name: string; quantity: number; totalPrice: string; imageUrl?: string | null }[];
    /** The language the customer booked in; the store's notices go out in it (`resolveReservationEmailLocale`). */
    locale?: string | null;
  };
  reservationUrl: string;
  /** Absolute logo URL for a browser rendering (never a `cid:` reference). */
  logoUrl: string | null;
  /** Precomputed so Stripe account details never cross the network. */
  showPaymentCta: boolean;
  /** An unsigned contract turns the contract email and the pickup reminder into a request to sign. */
  contractSigned: boolean;
  /**
   * The store's own wording (Settings > Notifications) for the notices the
   * dashboard previews before an action sends them, as the dispatcher merges it.
   */
  notificationContent?: {
    requestRejected?: EmailCustomContent;
    partialReturn?: EmailCustomContent;
    paymentRequested?: EmailCustomContent;
    depositAuthorizationRequested?: EmailCustomContent;
  } | null;
  /**
   * What the two "resend confirmation" emails need on top of the above. Optional
   * so contexts built elsewhere (landing demos) stay valid; without it those two
   * templates refuse to build instead of rendering a half-empty email.
   */
  confirmation?: ManualEmailConfirmationContext;
}

export interface ManualEmailConfirmationContext {
  /** The amounts the original confirmation states, as stored (`decimal` as strings). */
  subtotalAmount: string;
  discountAmount: string | null;
  deliveryFee: string | null;
  taxRate: string | null;
  subtotalExclTax: string | null;
  taxAmount: string | null;
  taxDisplayMode: "inclusive" | "exclusive" | null;
  /** Same order as `reservation.items`. */
  itemUnitPrices: string[];
  /** Store override of the confirmation text, resolved like the original send. */
  customContent: EmailCustomContent | null;
  /** The payment a payment confirmation is about; null when none qualifies. */
  payment: { amount: string; paidAt: string; method: string | null } | null;
}

export interface BuildManualEmailFromContextOptions {
  /** Real minted URL for a send; falls back to the reservation page (preview). */
  contractUrl?: string;
  /** Real minted URL for a send; falls back to the reservation page (preview). */
  accessUrl?: string;
  /** Real minted URL for a send; falls back to the reservation page (preview). */
  contractSignatureUrl?: string;
  /** `cid:` logo reference for a send; falls back to the context's URL. */
  logoUrl?: string | null;
}

export interface BuiltManualReservationEmail {
  to: string;
  subject: string;
  html: string;
  /**
   * `email_logs.templateType` to record once sent. Only the templates that
   * were historically logged carry one; the others stay out of the log.
   */
  logTemplateType?: string;
}

export type BuildManualReservationEmailFromContextResult =
  | BuiltManualReservationEmail
  | { error: string };

export async function buildManualReservationEmailFromContext(
  context: ManualEmailRenderContext,
  payload: ManualReservationEmailPayload,
  options: BuildManualEmailFromContextOptions = {},
): Promise<BuildManualReservationEmailFromContextResult> {
  const { store, customer, reservation } = context;
  const to = customer.email;
  const locale = getLocaleFromCountry(store.settings?.country);
  const logoUrl = options.logoUrl !== undefined ? options.logoUrl : context.logoUrl;
  const additionalMessage = payload.customMessage?.trim() || null;
  const customSubject = payload.customSubject?.trim() || null;
  const contractSignatureUrl = context.contractSigned
    ? undefined
    : (options.contractSignatureUrl ?? context.reservationUrl);

  switch (payload.templateId) {
    case "contract": {
      const { subject, element } = composeContractEmail({
        store,
        customer,
        reservationNumber: reservation.number,
        contractUrl: options.contractUrl ?? context.reservationUrl,
        contractSignatureUrl,
        additionalMessage,
        customSubject,
        locale,
        logoUrl,
      });

      return { to, subject, html: await render(element) };
    }

    case "payment_request": {
      const amount =
        Number.parseFloat(reservation.totalAmount) + Number.parseFloat(reservation.depositAmount);

      const { subject, element } = composeManualPaymentRequestEmail({
        store,
        customer,
        reservationNumber: reservation.number,
        amount,
        currency: reservation.currency,
        reservationUrl: context.reservationUrl,
        additionalMessage,
        customSubject,
        locale,
        logoUrl,
      });

      return { to, subject, html: await render(element) };
    }

    case "reminder_pickup": {
      const { subject, element } = composeReminderPickupEmail({
        store,
        customer,
        reservation: {
          ...toReservationEmailPlacesSource(reservation),
          number: reservation.number,
          startDate: new Date(reservation.startDate),
        },
        reservationUrl: context.reservationUrl,
        contractSignatureUrl,
        additionalMessage,
        locale,
        logoUrl,
      });

      return { to, subject, html: await render(element), logTemplateType: "reminder_pickup" };
    }

    case "reminder_return": {
      const { subject, element } = composeReminderReturnEmail({
        store,
        customer,
        reservation: {
          ...toReservationEmailPlacesSource(reservation),
          number: reservation.number,
          endDate: new Date(reservation.endDate),
        },
        additionalMessage,
        locale,
        logoUrl,
      });

      return { to, subject, html: await render(element), logTemplateType: "reminder_return" };
    }

    case "access_link": {
      const { subject, element } = composeInstantAccessEmail({
        store,
        customer,
        reservation: {
          number: reservation.number,
          startDate: new Date(reservation.startDate),
          endDate: new Date(reservation.endDate),
          totalAmount: Number.parseFloat(reservation.totalAmount),
          currency: reservation.currency,
        },
        items: reservation.items.map((item) => ({
          name: item.name,
          quantity: item.quantity,
          totalPrice: Number.parseFloat(item.totalPrice),
          imageUrl: item.imageUrl,
        })),
        accessUrl: options.accessUrl ?? context.reservationUrl,
        showPaymentCta: context.showPaymentCta,
        additionalMessage,
        locale,
        logoUrl,
      });

      return { to, subject, html: await render(element), logTemplateType: "instant_access" };
    }

    case "custom": {
      if (!additionalMessage) {
        return { error: "errors.messageRequired" };
      }

      const { subject, element } = composeCustomMessageEmail({
        store,
        customer,
        reservationNumber: reservation.number,
        message: additionalMessage,
        reservationUrl: context.reservationUrl,
        customSubject,
        locale,
        logoUrl,
      });

      return { to, subject, html: await render(element) };
    }

    // The two resends deliver the original automatic emails unchanged — same
    // composition, subject and locale — to the customer's current address. The
    // originals carry no free-text slot, so an additional message is ignored.
    case "reservation_confirmation": {
      const confirmation = context.confirmation;
      if (!confirmation) {
        return { error: "errors.invalidEmailTemplate" };
      }
      const toNumber = (value: string | null) => (value ? Number(value) : null);

      const { subject, element } = composeReservationConfirmationEmail({
        store,
        customer,
        reservation: {
          ...toReservationEmailPlacesSource(reservation),
          number: reservation.number,
          currency: reservation.currency,
          startDate: new Date(reservation.startDate),
          endDate: new Date(reservation.endDate),
          subtotalAmount: Number(confirmation.subtotalAmount),
          depositAmount: Number(reservation.depositAmount),
          totalAmount: Number(reservation.totalAmount),
          discountAmount: toNumber(confirmation.discountAmount),
          deliveryFee: toNumber(confirmation.deliveryFee),
          taxRate: toNumber(confirmation.taxRate),
          subtotalExclTax: toNumber(confirmation.subtotalExclTax),
          taxAmount: toNumber(confirmation.taxAmount),
          taxDisplayMode: confirmation.taxDisplayMode,
        },
        items: reservation.items.map((item, index) => ({
          name: item.name,
          quantity: item.quantity,
          unitPrice: Number(confirmation.itemUnitPrices[index] ?? 0),
          totalPrice: Number(item.totalPrice),
          imageUrl: item.imageUrl,
        })),
        reservationUrl: context.reservationUrl,
        contractSignatureUrl: options.contractSignatureUrl,
        customContent: confirmation.customContent ?? undefined,
        // The original confirmation follows the language the customer booked in.
        locale: resolveReservationEmailLocale(reservation.locale ?? null, store.settings?.country),
        logoUrl,
      });

      return {
        to,
        subject,
        html: await render(element),
        logTemplateType: "reservation_confirmation",
      };
    }

    case "payment_confirmation": {
      const confirmation = context.confirmation;
      if (!confirmation) {
        return { error: "errors.invalidEmailTemplate" };
      }
      if (!confirmation.payment) {
        return { error: "errors.noCompletedPayment" };
      }

      const { subject, element } = composePaymentConfirmationEmail({
        store,
        customer,
        reservationNumber: reservation.number,
        currency: reservation.currency,
        paymentAmount: Number(confirmation.payment.amount),
        paymentDate: new Date(confirmation.payment.paidAt),
        paymentMethod: confirmation.payment.method,
        reservationUrl: context.reservationUrl,
        contractSignatureUrl: options.contractSignatureUrl,
        // The original payment confirmation follows the store country.
        locale,
        logoUrl,
      });

      return {
        to,
        subject,
        html: await render(element),
        logTemplateType: "payment_confirmation",
      };
    }

    default:
      return { error: "errors.invalidEmailTemplate" };
  }
}
