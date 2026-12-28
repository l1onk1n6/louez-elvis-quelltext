"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { and, eq, inArray } from "drizzle-orm";

import {
  customers,
  db,
  invoicePayments,
  invoices,
  payments,
  reservationActivity,
  reservations,
} from "@louez/db";
import { isEmailConfigured } from "@louez/email";

import { auth } from "@/lib/auth";
import { isPlaceholderCustomerEmail } from "@/components/dashboard/util.advisor-conversation";
import { sendInvoiceEmail } from "@/lib/email/send-invoice-email";
import { getCurrentStore, hasPermission } from "@/lib/store-context";
import { nanoid } from "nanoid";

/**
 * Elvis (elvis.8, Stefan 23.12.2026): «Rechnung senden» im Aktionen-Menue der Buchung.
 * Eine bestehende Rechnung (keine Gutschrift) der Buchung geht mit ihrem PDF an den Kunden --
 * das PDF traegt den QR-Zahlteil, wenn die Rechnung offen erstellt wurde. Ist eine ihrer
 * Zahlungen noch offen, sagt der Text «zahlbar per Ueberweisung mit dem QR-Zahlteil».
 * Gesendet wird nur auf ausdruecklichen Klick nach dem Bestaetigungsdialog; protokolliert in
 * `email_logs` (sendInvoiceEmail) und im Verlauf der Buchung (`note_updated`, templateId
 * «invoice», wie der Unterschriftslink).
 */

const MAIL_LOCALES = new Set(["de", "en", "fr"]);
const isId = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 64;

export interface SendableInvoice {
  id: string;
  number: string;
  kind: "initial" | "complementary" | "credit_note";
  issueDate: string;
  totalInclTax: string;
  currency: string;
  /** Eine ihrer Zahlungen ist noch offen: der Text nennt den QR-Zahlteil. */
  open: boolean;
}

export type SendInvoicePreview =
  | { error: string }
  | {
      /** Null, wenn der Kunde keine zustellbare E-Mail-Adresse hat: dann wird nichts gesendet. */
      recipient: string | null;
      invoices: SendableInvoice[];
    };

// Wie isUndeliverableEmailAddress in @louez/email (nicht exportiert): .example/.invalid
// erreichen niemanden (RFC 2606) -- dafuer kein Versand und eine klare Meldung.
const isUndeliverableEmailAddress = (address: string) =>
  /\.(example|invalid)$/.test(address.trim().toLowerCase().split("@").pop() ?? "");

const usableEmail = (email: string | null | undefined): string | null => {
  const trimmed = email?.trim() ?? "";
  if (!trimmed || isPlaceholderCustomerEmail(trimmed) || isUndeliverableEmailAddress(trimmed)) {
    return null;
  }
  return trimmed;
};

type LoadedContext =
  | { error: string }
  | {
      store: NonNullable<Awaited<ReturnType<typeof getCurrentStore>>>;
      reservation: {
        id: string;
        number: string;
        locale: string | null;
        customerEmail: string | null;
      };
    };

async function loadContext(reservationId: unknown): Promise<LoadedContext> {
  if (!isId(reservationId)) return { error: "errors.reservationNotFound" };
  const store = await getCurrentStore();
  if (!store || !hasPermission(store.role, "write")) return { error: "errors.unauthorized" };
  const [reservation] = await db
    .select({
      id: reservations.id,
      number: reservations.number,
      locale: reservations.locale,
      customerEmail: customers.email,
    })
    .from(reservations)
    .leftJoin(customers, eq(customers.id, reservations.customerId))
    .where(and(eq(reservations.id, reservationId), eq(reservations.storeId, store.id)))
    .limit(1);
  if (!reservation) return { error: "errors.reservationNotFound" };
  return { store, reservation };
}

async function sendableInvoices(
  storeId: string,
  reservationId: string,
): Promise<SendableInvoice[]> {
  const rows = await db
    .select({
      id: invoices.id,
      number: invoices.number,
      kind: invoices.kind,
      issueDate: invoices.issueDate,
      totalInclTax: invoices.totalInclTax,
      currency: invoices.currency,
    })
    .from(invoices)
    .where(
      and(
        eq(invoices.storeId, storeId),
        eq(invoices.reservationId, reservationId),
        eq(invoices.type, "invoice"),
      ),
    )
    .orderBy(invoices.issueDate, invoices.number);
  if (rows.length === 0) return [];
  const open = await db
    .select({ invoiceId: invoicePayments.invoiceId })
    .from(invoicePayments)
    .innerJoin(payments, eq(payments.id, invoicePayments.paymentId))
    .where(
      and(
        inArray(
          invoicePayments.invoiceId,
          rows.map((row) => row.id),
        ),
        eq(payments.status, "pending"),
      ),
    );
  const openIds = new Set(open.map((row) => row.invoiceId));
  return rows.map((row) => ({ ...row, open: openIds.has(row.id) }));
}

/** Was der Bestaetigungsdialog zeigt: Empfaenger und die Rechnungen der Buchung. */
export async function getReservationInvoiceSendPreview(
  reservationId: string,
): Promise<SendInvoicePreview> {
  const context = await loadContext(reservationId);
  if ("error" in context) return { error: context.error };
  return {
    recipient: usableEmail(context.reservation.customerEmail),
    invoices: await sendableInvoices(context.store.id, context.reservation.id),
  };
}

export async function sendReservationInvoice(
  reservationId: string,
  invoiceId: string,
): Promise<{ success: true; to: string; number: string } | { error: string }> {
  const context = await loadContext(reservationId);
  if ("error" in context) return { error: context.error };
  const { store, reservation } = context;
  if (!isId(invoiceId)) return { error: "errors.invoiceNotFound" };

  const invoice = (await sendableInvoices(store.id, reservation.id)).find(
    (row) => row.id === invoiceId,
  );
  if (!invoice) return { error: "errors.invoiceNotFound" };
  const to = usableEmail(reservation.customerEmail);
  if (!to) return { error: "errors.customerWithoutEmail" };
  if (!isEmailConfigured()) return { error: "errors.emailSendFailed" };

  const locale =
    reservation.locale && MAIL_LOCALES.has(reservation.locale.slice(0, 2))
      ? reservation.locale.slice(0, 2)
      : "de";
  const t = await getTranslations({ locale, namespace: "dashboard.invoices.email" });
  const amount = `${invoice.currency} ${Number(invoice.totalInclTax).toFixed(2)}`;
  const bankDetails = (
    store.settings as { bankDetails?: string | null } | null | undefined
  )?.bankDetails?.trim();

  const mail = await sendInvoiceEmail({
    invoiceId: invoice.id,
    storeId: store.id,
    texts: {
      subject: t("subject", { number: invoice.number }),
      greeting: t("greeting"),
      intro: t("intro", { number: invoice.number, amount }),
      ...(invoice.open
        ? {
            paymentNote: [t("qrPaymentNote", { number: invoice.number }), bankDetails]
              .filter(Boolean)
              .join("<br>"),
          }
        : {}),
      closing: t("closing"),
    },
  });

  if (mail.status === "skipped") {
    return {
      error:
        mail.reason === "customer_without_email"
          ? "errors.customerWithoutEmail"
          : "errors.invoiceNotFound",
    };
  }
  const session = await auth();
  await db.insert(reservationActivity).values({
    id: nanoid(),
    reservationId: reservation.id,
    userId: session?.user?.id ?? null,
    activityType: "note_updated",
    metadata: {
      templateId: "invoice",
      invoiceNumber: invoice.number,
      to,
      open: invoice.open,
      status: mail.status,
    },
  });
  revalidatePath(`/dashboard/reservations/${reservation.id}`);
  if (mail.status !== "sent") return { error: "errors.emailSendFailed" };
  return { success: true, to, number: invoice.number };
}
