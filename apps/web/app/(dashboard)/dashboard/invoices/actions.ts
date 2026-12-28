"use server";

import { revalidatePath } from "next/cache";

import { nanoid } from "nanoid";
import { and, eq } from "drizzle-orm";

import { db, invoices, payments, reservations } from "@louez/db";

import {
  type InvoiceDraft,
  draftTotalCents,
  resolvePaymentIntent,
  toCustomItems,
  validateInvoiceDraft,
} from "@/lib/invoicing/invoice-draft";
import { sendInvoiceEmail } from "@/lib/email/send-invoice-email";
import { INVOICE_ONLY_RESERVATION_SOURCE } from "@louez/types";
import { generateInvoiceForPayment } from "@/lib/invoicing/service";
import { currentUserHasPermission, getCurrentStore, hasMenuAccess } from "@/lib/store-context";
import { getTranslations } from "next-intl/server";

import { createManualReservation } from "../reservations/actions";

/**
 * Eine Rechnung aus dem Formular «Neue Rechnung».
 *
 * Verkettet die drei Schritte, die heute von Hand noetig sind: Buchung
 * anlegen, Zahlung anlegen, Rechnung erzeugen. Elvis sieht nur das Formular.
 *
 * Die Buchung wird sofort auf `completed` gesetzt -- einerseits, damit sie
 * nicht wie eine offene Miete im Kalender haengt, andererseits weil der
 * Rechnungsdienst eine **offene** Mietzahlung nur dann verrechnet, wenn die
 * Buchung abgeschlossen ist. Genau das ist der Firmenfall: Rechnung geht
 * raus, das Geld kommt spaeter per Ueberweisung.
 */
export async function createInvoiceFromDraft(
  draft: InvoiceDraft & { issueDate?: string; sendEmail?: boolean },
) {
  const store = await getCurrentStore();
  if (!store) return { error: "errors.unauthorized" as const };
  // v3: wie die Eingangsrechnungen nur mit Schreibrecht und Menuerecht "invoices" (elvis.13 pruefte
  // hier nur den Laden -- jedes Mitglied haette Rechnungen anlegen/als bezahlt markieren koennen).
  if (!(await currentUserHasPermission("write")) || !(await hasMenuAccess("invoices"))) {
    return { error: "errors.unauthorized" as const };
  }

  const issues = validateInvoiceDraft(draft);
  if (issues.length > 0) return { error: "errors.invalidData" as const, issues };

  const totalCents = draftTotalCents(draft.lines);
  const intent = resolvePaymentIntent(draft);

  // Der Leistungstag. Die Buchung braucht einen Zeitraum; eine Stunde reicht,
  // sie belegt ohnehin kein Fahrzeug (freie Positionen ohne Produkt).
  const tag = /^\d{4}-\d{2}-\d{2}$/.test(draft.issueDate ?? "")
    ? (draft.issueDate as string)
    : new Date().toISOString().slice(0, 10);
  const start = new Date(`${tag}T08:00:00.000Z`);
  const ende = new Date(`${tag}T09:00:00.000Z`);

  const angelegt = await createManualReservation({
    customerId: draft.customerId ?? undefined,
    startDate: start,
    endDate: ende,
    items: [],
    customItems: toCustomItems(draft.lines),
    internalNotes: "Rechnung ohne Vermietung (Formular «Neue Rechnung»).",
    sendConfirmationEmail: false,
  });

  if (!angelegt || "error" in angelegt || !angelegt.reservationId) {
    return { error: ("error" in (angelegt ?? {}) ? angelegt.error : "errors.invalidData") as string };
  }
  const reservationId = angelegt.reservationId;

  // Ab hier kann etwas schiefgehen, nachdem die Buchung steht. Alles Weitere
  // meldet darum die Buchungsnummer mit, damit ein halber Vorgang auffindbar
  // ist statt still zu verschwinden.
  // Der Status wird hier direkt gesetzt, nicht ueber updateReservationStatus().
  // Jene Funktion verlangt vor "completed" ein unterschriebenes Rueckgabe-
  // protokoll, sobald die Filiale Protokolle als Pflicht fuehrt -- bei Elvis ist
  // das der Fall. Eine Rechnung ohne Vermietung hat aber kein Fahrzeug und darum
  // auch nichts zu protokollieren; die Sperre waere eine Huerde ohne Gegenstand.
  // Die uebrigen Aufgaben jener Funktion laufen hier ins Leere: die Buchung ist
  // Sekunden alt, hat keine Produktpositionen, keine Selbstbedienungs-Familie
  // und niemanden, der sie nebenher aendert.
  await db
    .update(reservations)
    .set({
      status: "completed",
      returnedAt: new Date(),
      // Die Herkunft trennt diesen Traeger von einer echten Miete: die
      // Buchungsliste blendet ihn aus, der Beleg bleibt an ihm haengen.
      source: INVOICE_ONLY_RESERVATION_SOURCE,
      updatedAt: new Date(),
    })
    .where(and(eq(reservations.id, reservationId), eq(reservations.storeId, store.id)));

  const paymentId = nanoid();
  await db.insert(payments).values({
    id: paymentId,
    reservationId,
    amount: (totalCents / 100).toFixed(2),
    type: "rental",
    method: intent.method,
    status: intent.status,
    currency: store.settings?.currency ?? "CHF",
    paidAt: intent.status === "completed" ? new Date() : null,
    notes:
      intent.status === "pending"
        ? "Offene Forderung: Rechnung gestellt, Zahlung noch nicht eingetroffen."
        : null,
  });

  const erzeugt = await generateInvoiceForPayment(paymentId);
  if (erzeugt.status !== "generated") {
    // Ohne Rechnung ist der ganze Vorgang gegenstandslos: Buchung und Zahlung
    // sind Sekunden alt und stammen allein aus diesem Aufruf. Beide werden
    // zurueckgenommen, damit niemand eine Phantombuchung mit Phantomzahlung
    // findet. Der Grund wird mitgemeldet, damit der Fehlschlag nachvollziehbar
    // bleibt.
    await db.delete(payments).where(eq(payments.id, paymentId));
    await db
      .update(reservations)
      .set({ status: "cancelled", updatedAt: new Date() })
      .where(and(eq(reservations.id, reservationId), eq(reservations.storeId, store.id)));

    return {
      error: "errors.invoiceNotGenerated" as const,
      reservationId,
      reason: erzeugt.status,
      rolledBack: true as const,
    };
  }

  const [beleg] = await db
    .select({ id: invoices.id, number: invoices.number })
    .from(invoices)
    .where(and(eq(invoices.reservationId, reservationId), eq(invoices.storeId, store.id)))
    .limit(1);

  // Die Rechnung verschicken. Scheitert der Versand, ist die Rechnung
  // trotzdem gueltig -- der Fehlschlag steht im Mailprotokoll und wird hier
  // zurueckgemeldet, statt den ganzen Vorgang scheitern zu lassen.
  let mail: Awaited<ReturnType<typeof sendInvoiceEmail>> | null = null;
  if (draft.sendEmail !== false && beleg?.id) {
    const t = await getTranslations("dashboard.invoices.email");
    const betrag = `${store.settings?.currency ?? "CHF"} ${(totalCents / 100).toFixed(2)}`;
    mail = await sendInvoiceEmail({
      invoiceId: beleg.id,
      storeId: store.id,
      texts: {
        subject: t("subject", { number: beleg.number }),
        greeting: t("greeting"),
        intro: t("intro", { number: beleg.number, amount: betrag }),
        paymentNote:
          intent.status === "pending" && intent.method === "transfer"
            ? [
                t("paymentNote", { number: beleg.number, amount: betrag }),
                // Die Bankverbindung steht seit dem 11.12. auch im Rechnungs-PDF.
                // Hier bleibt sie trotzdem: wer die Mail liest, soll ueberweisen
                // koennen, ohne den Anhang zu oeffnen.
                store.settings?.bankDetails?.trim(),
              ]
                .filter(Boolean)
                .join("<br>")
            : undefined,
        closing: t("closing"),
      },
    });
  }

  revalidatePath("/dashboard/invoices");
  revalidatePath(`/dashboard/reservations/${reservationId}`);

  return {
    success: true as const,
    reservationId,
    invoiceId: beleg?.id ?? null,
    invoiceNumber: beleg?.number ?? null,
    open: intent.status === "pending",
    email: mail?.status ?? "skipped",
  };
}

/**
 * Eine offene Forderung als bezahlt verbuchen. Setzt nur den Zahlungsstand;
 * die Rechnung bleibt unberuehrt, sie ist ein Beleg und kein Entwurf.
 */
export async function markInvoicePaymentPaid(paymentId: string, paidAt?: string) {
  const store = await getCurrentStore();
  if (!store) return { error: "errors.unauthorized" as const };
  // v3: wie die Eingangsrechnungen nur mit Schreibrecht und Menuerecht "invoices" (elvis.13 pruefte
  // hier nur den Laden -- jedes Mitglied haette Rechnungen anlegen/als bezahlt markieren koennen).
  if (!(await currentUserHasPermission("write")) || !(await hasMenuAccess("invoices"))) {
    return { error: "errors.unauthorized" as const };
  }

  const [zahlung] = await db
    .select({ id: payments.id, status: payments.status, reservationId: payments.reservationId })
    .from(payments)
    .innerJoin(reservations, eq(reservations.id, payments.reservationId))
    .where(and(eq(payments.id, paymentId), eq(reservations.storeId, store.id)))
    .limit(1);

  if (!zahlung) return { error: "errors.paymentNotFound" as const };
  if (zahlung.status !== "pending") return { error: "errors.invalidData" as const };

  const valuta = /^\d{4}-\d{2}-\d{2}$/.test(paidAt ?? "")
    ? new Date(`${paidAt}T12:00:00.000Z`)
    : new Date();

  await db
    .update(payments)
    .set({ status: "completed", paidAt: valuta, updatedAt: new Date() })
    .where(eq(payments.id, paymentId));

  revalidatePath("/dashboard/invoices");
  revalidatePath(`/dashboard/reservations/${zahlung.reservationId}`);
  return { success: true as const };
}
