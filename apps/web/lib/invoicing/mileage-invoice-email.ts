import { and, eq } from "drizzle-orm";
import { getTranslations } from "next-intl/server";

import { db, invoicePayments, payments, reservations, stores } from "@louez/db";

import { log } from "@/lib/evlog";
import { sendInvoiceEmail } from "@/lib/email/send-invoice-email";
import type { InvoiceGenerationResult } from "@/lib/invoicing/service";

const MAIL_LOCALES = new Set(["de", "en", "fr"]);

/**
 * Elvis (elvis.7, Stefan 23.12.2026): die Mehrkilometer-Rechnung geht von selbst an den
 * Kunden, sobald sie entsteht -- beim Abschluss des Rueckgabeprotokolls (Dashboard) oder
 * der Selbstmiete-Rueckgabe. Text «zahlbar per Ueberweisung mit QR-Zahlteil», das PDF mit dem
 * QR-Zahlteil im Anhang (`sendInvoiceEmail`, wie die offene Ueberweisung).
 *
 * Gesendet wird nur, wenn GENAU DIESER Aufruf die Rechnung erzeugt hat (`status: "generated"`):
 * `generateInvoiceForPayment` erzeugt je Zahlung unter Zeilensperre hoechstens eine Rechnung,
 * jeder weitere Aufruf antwortet `already_invoiced` -- so gibt es keinen Doppelversand, und
 * bestehende Rechnungen werden nie nachtraeglich verschickt. Kein Betrag (0 Mehrkilometer) =
 * keine Zahlung = kein Aufruf.
 *
 * Wirft nie: ein Fehler beim Versand laesst Rueckgabe, Zahlung und Rechnung stehen
 * (`email_logs` traegt den Fehlschlag, sofern es bis zum Versand kam).
 */
export async function sendMileageInvoiceEmail(params: {
  generation: InvoiceGenerationResult;
  paymentId: string;
}): Promise<"sent" | "skipped" | "failed"> {
  const { generation, paymentId } = params;
  if (generation.status !== "generated") return "skipped";
  try {
    const [row] = await db
      .select({
        amount: payments.amount,
        currency: payments.currency,
        notes: payments.notes,
        type: payments.type,
        status: payments.status,
        reservationNumber: reservations.number,
        locale: reservations.locale,
        storeId: reservations.storeId,
        settings: stores.settings,
      })
      .from(payments)
      .innerJoin(reservations, eq(reservations.id, payments.reservationId))
      .innerJoin(stores, eq(stores.id, reservations.storeId))
      .where(and(eq(payments.id, paymentId), eq(reservations.id, generation.reservationId)))
      .limit(1);
    // Nur die offene Nachbelastung: eine schon beglichene braucht keinen Zahlungsaufruf.
    if (!row || row.type !== "adjustment" || row.status !== "pending" || Number(row.amount) <= 0) {
      return "skipped";
    }
    const locale =
      row.locale && MAIL_LOCALES.has(row.locale.slice(0, 2)) ? row.locale.slice(0, 2) : "de";
    const t = await getTranslations({ locale, namespace: "dashboard.invoices.email" });
    const currency = row.currency || "CHF";
    // elvis.17: auf derselben Rechnung kann neben den Mehrkilometern die Verspaetung stehen
    // (zwei offene Nachbelastungen, eine Rechnung). Betrag und Text nennen dann beides.
    const linked = await db
      .select({ amount: payments.amount, notes: payments.notes, status: payments.status, type: payments.type })
      .from(invoicePayments)
      .innerJoin(payments, eq(payments.id, invoicePayments.paymentId))
      .where(eq(invoicePayments.invoiceId, generation.invoiceId));
    const charges = linked.filter((entry) => entry.type === "adjustment" && entry.status === "pending");
    const totalCents = (charges.length > 0 ? charges : [row]).reduce(
      (sum, entry) => sum + Math.round(Number(entry.amount) * 100),
      0,
    );
    const amount = `${currency} ${(totalCents / 100).toFixed(2)}`;
    const number = generation.number;
    const km = charges
      .map((entry) => /Mehrkilometer:\s*(\d+)\s*km/.exec(entry.notes ?? "")?.[1])
      .find(Boolean) ?? /Mehrkilometer:\s*(\d+)\s*km/.exec(row.notes ?? "")?.[1];
    const lateCharge = charges.find((entry) => /^Verspätung:\s*\d+\s*Tag/.test(entry.notes ?? ""));
    const lateDays = lateCharge ? Number(/^Verspätung:\s*(\d+)/.exec(lateCharge.notes ?? "")?.[1]) : 0;
    const lateAmount = lateCharge ? `${currency} ${Number(lateCharge.amount).toFixed(2)}` : "";
    const bankDetails = (
      row.settings as { bankDetails?: string | null } | null
    )?.bankDetails?.trim();
    const mail = await sendInvoiceEmail({
      invoiceId: generation.invoiceId,
      storeId: row.storeId,
      texts: {
        subject: lateDays > 0
          ? t(km ? "lateMileageSubject" : "lateSubject", { number })
          : t("mileageSubject", { number }),
        greeting: t("greeting"),
        intro: lateDays > 0
          ? t(km ? "lateMileageIntro" : "lateIntro", {
              reservation: row.reservationNumber,
              days: lateDays,
              lateAmount,
              km: km ?? "",
              number,
              amount,
            })
          : km
            ? t("mileageIntro", { reservation: row.reservationNumber, km, number, amount })
            : t("intro", { number, amount }),
        paymentNote: [t("mileagePaymentNote", { number }), bankDetails]
          .filter(Boolean)
          .join("<br>"),
        closing: t("closing"),
      },
    });
    if (mail.status !== "sent") {
      log.warn("invoicing", `mileage invoice email ${mail.status}: ${mail.reason ?? ""}`);
    }
    return mail.status;
  } catch (error) {
    log.error(
      "invoicing",
      `mileage invoice email failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    return "failed";
  }
}
