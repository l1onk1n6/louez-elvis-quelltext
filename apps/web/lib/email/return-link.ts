import "server-only";

import { and, eq } from "drizzle-orm";

import { customers, db, products, reservationItems, reservations, stores } from "@louez/db";

import { env } from "@/env";
import { findOwnerEmail } from "@/lib/notifications/admin-email";
import {
  RETURN_LINK_CONFIRMATION_TEMPLATE,
  RETURN_LINK_EMAIL_TEMPLATE,
  RETURN_LINK_OWNER_TEMPLATE,
} from "@/lib/reservations/return-link-model";

import { sendEmail, type EmailAttachment } from "./client";
import { formatEmailDateInStoreTimezone, getStoreTimezoneLabel } from "./date-time";
import { getDateFormatPatterns } from "./i18n";
import { logEmail } from "./send";
import {
  customerReturnConfirmationContent,
  ownerReturnNoticeContent,
  returnLinkEmailContent,
  type CustomerReturnSummary,
} from "./util.return-link";

/**
 * Elvis (elvis.19): die Mails der Rueckgabe per Link. Jede wird in email_logs vermerkt,
 * gesendet oder gescheitert; ein Fehler beim Versand macht nichts rueckgaengig.
 */

type StoreSettingsLike = { timezone?: string | null; country?: string | null } | null | undefined;

export function formatStoreDateTime(date: Date, settings: StoreSettingsLike): string {
  const timezone = settings?.timezone;
  const country = settings?.country;
  return `${formatEmailDateInStoreTimezone(date, "de", getDateFormatPatterns("de").full, timezone, country)} (${getStoreTimezoneLabel(date, timezone, country)})`;
}

async function sendLogged(input: {
  storeId: string;
  reservationId: string;
  customerId?: string;
  to: string;
  subject: string;
  html: string;
  fromName: string;
  templateType: string;
  attachments?: EmailAttachment[];
}): Promise<boolean> {
  try {
    const result = await sendEmail({
      to: input.to,
      subject: input.subject,
      html: input.html,
      fromName: input.fromName,
      ...(input.attachments?.length ? { attachments: input.attachments } : {}),
    });
    await logEmail({
      storeId: input.storeId,
      reservationId: input.reservationId,
      customerId: input.customerId,
      to: input.to,
      subject: input.subject,
      templateType: input.templateType,
      status: "sent",
      messageId: result?.messageId,
    });
    return true;
  } catch (error) {
    await logEmail({
      storeId: input.storeId,
      reservationId: input.reservationId,
      customerId: input.customerId,
      to: input.to,
      subject: input.subject,
      templateType: input.templateType,
      status: "failed",
      error: error instanceof Error ? error.message : "unknown",
    });
    return false;
  }
}

/** Der Link an den Kunden der Buchung. */
export async function sendReturnLinkEmail(input: {
  storeId: string;
  reservationId: string;
  url: string;
  expiresAt: Date;
}): Promise<{ sent: true; to: string } | { sent: false; reason: "noEmail" | "failed" }> {
  const [row] = await db
    .select({
      number: reservations.number,
      customerId: customers.id,
      firstName: customers.firstName,
      email: customers.email,
      storeName: stores.name,
      settings: stores.settings,
    })
    .from(reservations)
    .innerJoin(customers, eq(customers.id, reservations.customerId))
    .innerJoin(stores, eq(stores.id, reservations.storeId))
    .where(and(eq(reservations.id, input.reservationId), eq(reservations.storeId, input.storeId)))
    .limit(1);
  if (!row?.email) return { sent: false, reason: "noEmail" };
  const productRows = await db
    .select({ name: products.name })
    .from(reservationItems)
    .innerJoin(products, eq(products.id, reservationItems.productId))
    .where(eq(reservationItems.reservationId, input.reservationId));
  const vehicle = [...new Set(productRows.map((p) => p.name))].join(", ") || "Ihrer Miete";
  const { subject, html } = returnLinkEmailContent({
    firstName: row.firstName,
    storeName: row.storeName,
    reservationNumber: row.number,
    vehicle,
    url: input.url,
    validUntil: formatStoreDateTime(input.expiresAt, row.settings),
  });
  const sent = await sendLogged({
    storeId: input.storeId,
    reservationId: input.reservationId,
    customerId: row.customerId,
    to: row.email,
    subject,
    html,
    fromName: row.storeName,
    templateType: RETURN_LINK_EMAIL_TEMPLATE,
  });
  return sent ? { sent: true, to: row.email } : { sent: false, reason: "failed" };
}

/** Nach der Rueckgabe: Bestaetigung an den Kunden (mit Protokoll) und Meldung an Elvis. */
export async function sendCustomerReturnEmails(input: {
  storeId: string;
  reservationId: string;
  customerId: string;
  customerEmail: string | null;
  storeEmail: string | null;
  summary: CustomerReturnSummary;
  protocol: { buffer: Buffer; fileName: string } | null;
}): Promise<{ customer: boolean; owner: boolean }> {
  const result = { customer: false, owner: false };
  if (input.customerEmail) {
    const { subject, html } = customerReturnConfirmationContent(input.summary, {
      hasProtocol: Boolean(input.protocol),
    });
    result.customer = await sendLogged({
      storeId: input.storeId,
      reservationId: input.reservationId,
      customerId: input.customerId,
      to: input.customerEmail,
      subject,
      html,
      fromName: input.summary.storeName,
      templateType: RETURN_LINK_CONFIRMATION_TEMPLATE,
      attachments: input.protocol ? [{ filename: input.protocol.fileName, content: input.protocol.buffer }] : [],
    });
  }
  const ownerTo = input.storeEmail || (await findOwnerEmail(input.storeId));
  if (ownerTo) {
    const { subject, html } = ownerReturnNoticeContent(
      input.summary,
      `${env.NEXT_PUBLIC_APP_URL}/dashboard/reservations/${input.reservationId}`,
    );
    result.owner = await sendLogged({
      storeId: input.storeId,
      reservationId: input.reservationId,
      to: ownerTo,
      subject,
      html,
      fromName: input.summary.storeName,
      templateType: RETURN_LINK_OWNER_TEMPLATE,
    });
  }
  return result;
}
