import "server-only";

import { render } from "@react-email/render";
import { db, reservations } from "@louez/db";
import { getLogoForLightBackground } from "@louez/utils";
import { eq } from "drizzle-orm";

import { sendEmail, type EmailAttachment } from "./client";
import { composeCustomMessageEmail } from "./compose";
import { formatEmailDateInStoreTimezone, getStoreTimezoneLabel } from "./date-time";
import { getDateFormatPatterns } from "./i18n";
import { resolveEmailLogo } from "./logo";
import { logEmail } from "./send";
import { selfServiceStartedText } from "./util.self-service-started";

/** `email_logs.templateType` of the notice. */
export const SELF_SERVICE_STARTED_TEMPLATE = "self_service_started";

/**
 * Tells the customer that the self-service rental they just signed for is
 * running. Before v3 the pickup sent the ordinary booking confirmation, whose
 * "bring your ID to the counter" does not fit a pickup without staff; v3 sent
 * nothing. Best effort: the pickup is committed, so a failing e-mail is only
 * logged.
 */
export async function sendSelfServiceStartedEmail(input: {
  reservationId: string;
  segmentKind: "initial" | "extension";
  /** The customer's own self-service link, where the return happens. */
  rentalUrl: string;
  contract?: { fileName: string; fileUrl: string } | null;
}): Promise<{ sent: boolean }> {
  const reservation = await db.query.reservations.findFirst({
    where: eq(reservations.id, input.reservationId),
    columns: { id: true, number: true, endDate: true, storeId: true, customerId: true },
    with: {
      customer: { columns: { firstName: true, lastName: true, email: true } },
      store: true,
    },
  });
  const email = reservation?.customer?.email;
  if (!reservation || !email || !reservation.store) return { sent: false };
  const store = reservation.store;

  const timezone = store.settings?.timezone;
  const country = store.settings?.country;
  const returnBy = `${formatEmailDateInStoreTimezone(
    reservation.endDate,
    "de",
    getDateFormatPatterns("de").full,
    timezone,
    country,
  )} (${getStoreTimezoneLabel(reservation.endDate, timezone, country)})`;

  const attachments: EmailAttachment[] = [];
  const pdfBase64 = input.contract?.fileUrl.split(",").at(-1);
  if (input.contract && pdfBase64) {
    attachments.push({ filename: input.contract.fileName, content: Buffer.from(pdfBase64, "base64") });
  }

  const text = selfServiceStartedText({
    segmentKind: input.segmentKind,
    returnBy,
    hasContract: attachments.length > 0,
  });
  const subject = `${text.subject} – #${reservation.number} - ${store.name}`;

  const logo = await resolveEmailLogo(getLogoForLightBackground(store));
  const { element } = composeCustomMessageEmail({
    store,
    customer: reservation.customer,
    reservationNumber: reservation.number,
    message: text.message,
    reservationUrl: input.rentalUrl,
    customSubject: subject,
    locale: "de",
    logoUrl: logo.url,
  });
  const html = await render(element);

  try {
    const result = await sendEmail({
      to: email,
      subject,
      html,
      attachments: [...logo.attachments, ...attachments],
      fromName: store.name,
    });
    await logEmail({
      storeId: store.id,
      reservationId: reservation.id,
      customerId: reservation.customerId,
      to: email,
      subject,
      templateType: SELF_SERVICE_STARTED_TEMPLATE,
      status: "sent",
      messageId: result.messageId,
    });
    return { sent: true };
  } catch (error) {
    await logEmail({
      storeId: store.id,
      reservationId: reservation.id,
      customerId: reservation.customerId,
      to: email,
      subject,
      templateType: SELF_SERVICE_STARTED_TEMPLATE,
      status: "failed",
      error: String(error),
    });
    return { sent: false };
  }
}
