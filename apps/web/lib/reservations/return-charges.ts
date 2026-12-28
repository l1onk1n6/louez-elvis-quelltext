import "server-only";

import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";

import {
  db,
  inspections,
  markReservation,
  payments,
  reservationActivity,
  reservations,
  stores,
  type Transaction,
} from "@louez/db";

import { log } from "@/lib/evlog";
import { sendMileageInvoiceEmail } from "@/lib/invoicing/mileage-invoice-email";
import { generateInvoiceForPayment } from "@/lib/invoicing/service";
import { getIncludedRentalKilometres } from "@/lib/reservations/mileage";
import {
  computeLateReturn,
  formatLateReturnNote,
  type LateReturnResult,
} from "@/lib/reservations/late-return";
import { loadLateReturnItems } from "@/lib/reservations/late-return.server";

/**
 * Was eine Rueckgabe nachbelastet: Verspaetung (elvis.17, Regel 24.12.2026) und
 * Mehrkilometer (elvis.13). Bis elvis.18 stand diese Rechnung nur in
 * `completeInspection` (Rueckgabeprotokoll im Dashboard); seit elvis.19 rechnet die
 * Rueckgabe durch den Kunden per Link mit genau derselben Funktion.
 */
export type ReturnChargePlan = {
  late: LateReturnResult | null;
  lateNote: string | null;
  latePaymentId: string | null;
  lateCurrency: string;
  /** Der Zeitpunkt, nach dem die Verspaetung gerechnet wurde. */
  actualReturn: Date | null;
  mileage: {
    excessKm: number;
    chargeAmount: number;
    currency: string;
    allowanceNote?: string;
  } | null;
  mileagePaymentId: string | null;
};

type Reader = Pick<typeof db, "select">;

/**
 * Rechnet die Nachbelastungen einer Rueckgabe. `requestedReturnAt` (nur Dashboard)
 * gilt zwischen Abholung und jetzt (5 min Uhrenspiel); ausserhalb: "invalid".
 * Die Mehrkilometer braucht einen Rueckgabestand und den Stand der Abholung.
 */
export async function planReturnCharges(
  reader: Reader,
  input: {
    reservationId: string;
    storeId: string;
    now: Date;
    requestedReturnAt?: string | null;
    returnOdometerKm: number | null;
  },
): Promise<ReturnChargePlan | "invalid"> {
  const plan: ReturnChargePlan = {
    late: null,
    lateNote: null,
    latePaymentId: null,
    lateCurrency: "CHF",
    actualReturn: null,
    mileage: null,
    mileagePaymentId: null,
  };
  const { reservationId, storeId, now } = input;

  // Elvis (elvis.17, Regel 24.12.2026): es zaehlt das echte Rueckgabedatum -- der Abschluss
  // des Protokolls. Ueber 60 Minuten Kulanz kostet jeder angefangene Tag den Tagestarif
  // (lib/reservations/late-return), als eigene offene Nachbelastung; die Freikilometer wachsen
  // je Zusatztag um die Tagespauschale. Frueher zurueck aendert nichts.
  const [rental] = await reader
    .select({
      startDate: reservations.startDate,
      pickedUpAt: reservations.pickedUpAt,
      endDate: reservations.endDate,
      dailyAllowanceKm: reservations.dailyMileageAllowanceKm,
      mileageRate: reservations.mileageRatePerKm,
      settings: stores.settings,
    })
    .from(reservations)
    .innerJoin(stores, eq(stores.id, reservations.storeId))
    .where(and(eq(reservations.id, reservationId), eq(reservations.storeId, storeId)))
    .limit(1);
  if (rental) {
    // Eine angegebene Rueckgabezeit gilt nur zwischen Abholung und jetzt (5 min Uhrenspiel).
    let actualReturn = now;
    if (input.requestedReturnAt) {
      const angegeben = new Date(input.requestedReturnAt);
      const frueheste = rental.pickedUpAt ?? rental.startDate;
      if (
        !Number.isFinite(angegeben.getTime()) ||
        angegeben.getTime() > now.getTime() + 5 * 60 * 1000 ||
        angegeben.getTime() < frueheste.getTime()
      ) {
        return "invalid";
      }
      actualReturn = angegeben.getTime() > now.getTime() ? now : angegeben;
    }
    plan.actualReturn = actualReturn;
    plan.lateCurrency = rental.settings?.currency || "CHF";
    plan.late = computeLateReturn({
      bookedEnd: rental.endDate,
      actualReturn,
      items: await loadLateReturnItems(reader, [reservationId]),
      dailyMileageAllowanceKm: rental.dailyAllowanceKm,
      timezone: rental.settings?.timezone ?? undefined,
    });
    if (plan.late.amount > 0) {
      plan.latePaymentId = nanoid();
      plan.lateNote = formatLateReturnNote(plan.late, plan.lateCurrency);
    }
  }

  if (input.returnOdometerKm !== null && rental) {
    const [departure] = await reader
      .select({ odometerKm: inspections.odometerKm })
      .from(inspections)
      .where(and(eq(inspections.reservationId, reservationId), eq(inspections.type, "departure")))
      .limit(1);
    if (departure?.odometerKm != null) {
      // Schutz fuer Altdaten (Rueckgabe unter Abholstand wird vorher abgewiesen).
      const drivenKm = Math.max(0, input.returnOdometerKm - departure.odometerKm);
      const allowedKm = getIncludedRentalKilometres(
        [
          {
            startDate: rental.startDate,
            endDate: rental.endDate,
            dailyMileageAllowanceKm: rental.dailyAllowanceKm,
            mileageRatePerKm: rental.mileageRate,
          },
        ],
        rental.settings?.timezone ?? undefined,
      );
      const extraKm = plan.late?.extraAllowanceKm ?? 0;
      const excessKm = allowedKm === null ? 0 : Math.max(0, drivenKm - (allowedKm + extraKm));
      const chargeAmount = Math.round(excessKm * Number(rental.mileageRate) * 100) / 100;
      const lateDays = plan.late?.lateDays ?? 0;
      plan.mileage = {
        excessKm,
        chargeAmount,
        currency: rental.settings?.currency || "CHF",
        ...(allowedKm !== null && extraKm > 0
          ? {
              allowanceNote: ` (Freikilometer inkl. ${lateDays === 1 ? "1 Zusatztag" : `${lateDays} Zusatztage`}: ${(allowedKm + extraKm).toLocaleString("de-CH")} km)`,
            }
          : {}),
      };
      if (chargeAmount > 0) plan.mileagePaymentId = nanoid();
    }
  }
  return plan;
}

/**
 * Schreibt die offenen Nachbelastungen eines Plans (Zahlungen und Verlauf) in die
 * Transaktion der Rueckgabe. `source` markiert, wer die Rueckgabe erfasst hat
 * (fehlt beim Dashboard, wie bis elvis.18).
 */
export async function writeReturnCharges(
  tx: Transaction,
  input: {
    reservationId: string;
    storeId: string;
    userId: string | null;
    now: Date;
    plan: ReturnChargePlan;
    source?: string;
  },
): Promise<void> {
  const { reservationId, storeId, userId, now, plan } = input;
  const source = input.source ? { source: input.source } : {};
  if (plan.mileagePaymentId && plan.mileage) {
    await tx.insert(payments).values({
      id: plan.mileagePaymentId,
      reservationId,
      amount: plan.mileage.chargeAmount.toFixed(2),
      type: "adjustment",
      method: "other",
      status: "pending",
      currency: plan.mileage.currency,
      notes: "Mehrkilometer: " + plan.mileage.excessKm + " km" + (plan.mileage.allowanceNote ?? ""),
      createdAt: now,
      updatedAt: now,
    });
    // Abrechnungs-Schnappschuss der Buchung liest payments ([DL-13]).
    await markReservation(tx, { id: reservationId, storeId });
    await tx.insert(reservationActivity).values({
      reservationId,
      activityType: "payment_initiated",
      userId,
      metadata: {
        kind: "mileage_charge_created",
        amount: plan.mileage.chargeAmount.toFixed(2),
        excessKm: plan.mileage.excessKm,
        ...source,
      },
    });
  }

  if (plan.latePaymentId && plan.late && plan.lateNote) {
    await tx.insert(payments).values({
      id: plan.latePaymentId,
      reservationId,
      amount: plan.late.amount.toFixed(2),
      type: "adjustment",
      method: "other",
      status: "pending",
      currency: plan.lateCurrency,
      notes: plan.lateNote,
      createdAt: now,
      updatedAt: now,
    });
    await markReservation(tx, { id: reservationId, storeId });
    await tx.insert(reservationActivity).values({
      reservationId,
      activityType: "payment_initiated",
      userId,
      description: plan.lateNote,
      metadata: {
        kind: "late_return_charge_created",
        amount: plan.late.amount.toFixed(2),
        lateDays: plan.late.lateDays,
        minutesLate: plan.late.minutesLate,
        dayRates: plan.late.dayRates,
        extraAllowanceKm: plan.late.extraAllowanceKm,
        actualReturnAt: plan.actualReturn?.toISOString() ?? null,
        ...source,
      },
    });
  }
}

/** Die Verspaetung im Verlaufseintrag «Rueckgabeprotokoll abgeschlossen» (seit elvis.17). */
export function lateReturnActivityMetadata(plan: ReturnChargePlan) {
  if (!plan.late) return null;
  return {
    minutesLate: plan.late.minutesLate,
    lateDays: plan.late.lateDays,
    withinGrace: plan.late.withinGrace,
    amount: plan.late.amount.toFixed(2),
    actualReturnAt: plan.actualReturn?.toISOString() ?? null,
  };
}

/**
 * Nach dem Commit: die Zusatzrechnung (Verspaetung und Mehrkilometer auf EINER Rechnung,
 * ein QR-Zahlteil, elvis.17) und ihr Versand an den Kunden (elvis.7, nie doppelt). Ein Fehler
 * hier haelt die Rueckgabe nicht auf.
 */
export async function issueReturnChargeInvoice(plan: ReturnChargePlan): Promise<void> {
  const chargePaymentIds = [plan.mileagePaymentId, plan.latePaymentId].filter(
    (id): id is string => Boolean(id),
  );
  if (chargePaymentIds.length === 0) return;
  const [primaryPaymentId, ...additionalPaymentIds] = chargePaymentIds as [string, ...string[]];
  try {
    const generation = await generateInvoiceForPayment(primaryPaymentId, {
      allowPendingAdjustment: true,
      additionalPendingAdjustmentIds: additionalPaymentIds,
    });
    await sendMileageInvoiceEmail({ generation, paymentId: primaryPaymentId });
  } catch (error) {
    log.error(
      "invoicing",
      `mileage invoice failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
