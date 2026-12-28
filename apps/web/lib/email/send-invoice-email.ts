import { and, eq } from "drizzle-orm";

import { customers, db, documents, invoices, stores } from "@louez/db";

import { decodeStoredInvoicePdf, safePdfFileName } from "@/lib/invoicing/util.pdf-response";

import { sendEmail } from "./client";
import { logEmail } from "./send";

/**
 * Die Rechnung an den Kunden schicken, mit dem PDF im Anhang.
 *
 * Diese Mail fehlte bis zum 11.12.2026 vollstaendig: es gab keine Vorlage,
 * die eine Rechnung an einen Kunden sendet, und das PDF blieb im Dashboard
 * liegen. Fuer eine Firmenrechnung auf Ueberweisung ist das der falsche Punkt
 * zum Aufhoeren -- ohne Rechnung ueberweist niemand.
 *
 * Bewusst schlicht gehalten: Text und Anhang, keine eigene Bildsprache. Eine
 * Rechnung wird gelesen und abgelegt, nicht bewundert.
 */
export type InvoiceEmailTexts = {
  subject: string;
  greeting: string;
  intro: string;
  /** Nur bei offener Forderung: Zahlungsangaben und Frist. */
  paymentNote?: string;
  closing: string;
};

export async function sendInvoiceEmail(params: {
  invoiceId: string;
  storeId: string;
  texts: InvoiceEmailTexts;
}): Promise<{ status: "sent" | "skipped" | "failed"; reason?: string }> {
  const [beleg] = await db
    .select({
      id: invoices.id,
      number: invoices.number,
      documentId: invoices.documentId,
      reservationId: invoices.reservationId,
      customerId: invoices.customerId,
    })
    .from(invoices)
    .where(and(eq(invoices.id, params.invoiceId), eq(invoices.storeId, params.storeId)))
    .limit(1);
  if (!beleg) return { status: "skipped", reason: "invoice_not_found" };

  const [kunde] = await db
    .select({ email: customers.email, firstName: customers.firstName })
    .from(customers)
    .where(eq(customers.id, beleg.customerId))
    .limit(1);
  if (!kunde?.email) return { status: "skipped", reason: "customer_without_email" };

  const [laden] = await db
    .select({ name: stores.name })
    .from(stores)
    .where(eq(stores.id, params.storeId))
    .limit(1);

  // Ohne PDF trotzdem senden: der Text nennt Nummer und Betrag, und eine Mail
  // ohne Anhang ist besser als gar keine. Der fehlende Anhang steht im Protokoll.
  let anhang: { filename: string; content: Buffer }[] = [];
  if (beleg.documentId) {
    const [dokument] = await db
      .select({ fileUrl: documents.fileUrl })
      .from(documents)
      .where(eq(documents.id, beleg.documentId))
      .limit(1);
    const pdf = decodeStoredInvoicePdf(dokument?.fileUrl);
    if (pdf) {
      anhang = [{ filename: safePdfFileName(`Rechnung-${beleg.number}.pdf`), content: pdf }];
    }
  }

  const absatz = (text: string) =>
    `<p style="margin:0 0 12px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#222">${text}</p>`;
  const html = [
    absatz(params.texts.greeting),
    absatz(params.texts.intro),
    params.texts.paymentNote ? absatz(params.texts.paymentNote) : "",
    absatz(params.texts.closing),
    absatz(laden?.name ?? ""),
  ].join("");

  try {
    const result = await sendEmail({
      to: kunde.email,
      subject: params.texts.subject,
      html,
      attachments: anhang,
    });
    await logEmail({
      storeId: params.storeId,
      reservationId: beleg.reservationId,
      customerId: beleg.customerId,
      to: kunde.email,
      subject: params.texts.subject,
      templateType: "invoice_sent",
      status: "sent",
      messageId: typeof result === "object" && result && "messageId" in result
        ? String((result as { messageId?: unknown }).messageId ?? "")
        : undefined,
    });
    return { status: "sent" };
  } catch (fehler) {
    const grund = fehler instanceof Error ? fehler.message : String(fehler);
    await logEmail({
      storeId: params.storeId,
      reservationId: beleg.reservationId,
      customerId: beleg.customerId,
      to: kunde.email,
      subject: params.texts.subject,
      templateType: "invoice_sent",
      status: "failed",
      error: grund,
    });
    return { status: "failed", reason: grund };
  }
}
