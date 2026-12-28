import { renderToBuffer } from "@react-pdf/renderer";
import {
  db,
  documents,
  invoicePayments,
  invoices,
  isPaymentReceiptSql,
  payments,
  reservations,
  storeIntegrations,
  storeLegalProfiles,
} from "@louez/db";
import type { InvoiceAddressSnapshot, StoreSettings } from "@louez/types";
import { isStripeRefundRow, resolveReservationBilling } from "@louez/utils";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { nanoid } from "nanoid";

import { log } from "@/lib/evlog";
import { getLocaleFromCountry } from "@/lib/email/i18n";
import { InvoiceDocument } from "@/lib/pdf/invoice";
import { getPdfStoreLogo } from "@/lib/pdf/store-logo";
import { brauchtZahlteil, renderQrZahlteilDataUrl } from "@/lib/pdf/qr-zahlteil";
import { isOpenTransferRental } from "@/lib/invoicing/open-transfer";
import { isStandaloneMode } from "@/lib/deployment";
import { generateContract } from "@/lib/pdf/generate";
import { reservationCurrency } from "@/lib/reservations/payment-billing-facts";
import { formatStoreDate } from "@/lib/utils/store-date";

import { buildCreditNoteSnapshots, buildInvoiceSnapshots, invoiceKindForPayment } from "./core";
import { getPaymentInvoiceGenerationEligibility } from "./eligibility";
import { isElectronicInvoicingEnabled } from "./feature";
import { attachTwintRentalReceipt, twintRentalRequestFilter } from "./twint-rental-ledger";
import { claimInvoiceNumber } from "./sequence";
import { tryTransmitInvoiceNow } from "./superpdp-transmission";

function getElvisInvoiceIdentity(
  sellerName: string,
  country: string | null | undefined,
  store: { name: string; address: string | null; settings: StoreSettings | null },
): { legalName: string; address: InvoiceAddressSnapshot | null } | null {
  const legalName = store.name.trim();
  if (!isStandaloneMode() || country?.toUpperCase() !== "CH" ||
      legalName.toLowerCase() !== "elvis vermietung" ||
      !["rippa switzerland", "elvis vermietung"].includes(sellerName.trim().toLowerCase())) {
    return null;
  }

  // Use the same address source as the rental contract.
  const billing = store.settings?.billingAddress;
  const customBilling = billing && !billing.useSameAsStore ? billing : null;
  const street = customBilling?.address?.trim() || store.address?.trim();
  return {
    legalName,
    address: street ? {
      address: street,
      addressComplement: null,
      postalCode: customBilling?.address?.trim() ? (customBilling.postalCode?.trim() ?? "") : "",
      city: customBilling?.address?.trim() ? (customBilling.city?.trim() ?? "") : "",
      country: customBilling?.address?.trim() ? (customBilling.country?.trim() || "CH") : "CH",
    } : null,
  };
}

const REVENUE_PAYMENT_TYPES = new Set(["rental", "damage", "adjustment", "deposit_capture"]);

export type InvoiceGenerationSkipReason =
  | "payment_not_found"
  | "payment_not_eligible"
  | "reservation_not_completed"
  | "already_invoiced"
  | "invoicing_disabled"
  | "feature_disabled"
  | "generation_failed"
  /** A test reservation is never invoiced (packages/db test-reservations.ts). */
  | "test_reservation";

export type InvoiceGenerationResult =
  | {
      status: "generated";
      invoiceId: string;
      documentId: string;
      number: string;
      reservationId: string;
      kind: "initial" | "complementary" | "credit_note";
      /**
       * Erste Rechnung dieser Buchung — eine Aussage ueber die Reihenfolge,
       * nicht ueber die Art. Daran haengt die Vertragserzeugung.
       */
      isFirstInvoice: boolean;
    }
  | { status: "skipped"; reason: InvoiceGenerationSkipReason };

function skipped(reason: InvoiceGenerationSkipReason): InvoiceGenerationResult {
  return { status: "skipped", reason };
}

/**
 * Whether the store's documents go out with its reservations: its invoicing on and
 * electronic invoicing open to it. Where they do, a test reservation's confirmation
 * attaches its watermarked contract (delivery.ts), and nothing else.
 */
export async function isStoreInvoiceGenerationEnabled(storeId: string): Promise<boolean> {
  const [profile] = await db
    .select({ storeId: storeLegalProfiles.storeId })
    .from(storeLegalProfiles)
    .where(
      and(eq(storeLegalProfiles.storeId, storeId), eq(storeLegalProfiles.invoicingEnabled, true)),
    )
    .limit(1);
  return Boolean(profile) && (await isElectronicInvoicingEnabled(storeId));
}

export type InvoiceGenerationOptions = {
  allowPendingAdjustment?: boolean;
  allowPendingTwintRental?: boolean;
  allowPendingTransferRental?: boolean;
  /**
   * Elvis (elvis.17): weitere offene Nachbelastungen (adjustment, pending) DERSELBEN Buchung,
   * die auf dieselbe Rechnung kommen -- Verspaetung neben Mehrkilometern. Nur zusammen mit
   * einer Nachbelastung als Hauptzahlung; eine schon verrechnete Zahlung wird uebergangen.
   */
  additionalPendingAdjustmentIds?: string[];
};

export async function generateInvoiceForPayment(
  paymentId: string,
  // Elvis (twint, wie elvis.13): der Beleg einer TWINT-Selbstmiete entsteht vor der Zahlung
  // (offene Zahlungsanforderung); spaetere Zahlungen werden an ihn angehaengt.
  // Elvis (wie elvis.13): offene Mehrkilometer-Nachbelastung (adjustment) bekommt ihren Beleg.
  // v3 (Stefan 22.12.2026): eine von Hand erfasste Ueberweisung der Miete ist offen und bekommt ihren
  // Beleg sofort (mit QR-Zahlteil), nicht erst nach der Rueckgabe (lib/invoicing/open-transfer).
  options: InvoiceGenerationOptions = {},
): Promise<InvoiceGenerationResult> {
  return db.transaction(async (tx) => {
    const [paymentRef] = await tx.select({ reservationId: payments.reservationId }).from(payments)
      .where(eq(payments.id, paymentId)).limit(1);
    if (!paymentRef) return skipped("payment_not_found");
    const [lockedReservation] = await tx.select({ status: reservations.status }).from(reservations)
      .where(eq(reservations.id, paymentRef.reservationId)).for("update");
    if (!lockedReservation) return skipped("payment_not_found");
    await tx.select({ id: payments.id }).from(payments).where(eq(payments.id, paymentId)).for("update");

    const payment = await tx.query.payments.findFirst({
      where: eq(payments.id, paymentId),
      columns: {
        id: true,
        amount: true,
        type: true,
        method: true,
        status: true,
        stripeRefundId: true,
        refundOfPaymentId: true,
        currency: true,
        notes: true,
        paidAt: true,
        createdAt: true,
      },
      with: {
        reservation: {
          columns: {
            id: true,
            storeId: true,
            customerId: true,
            deliveryFee: true,
            discountAmount: true,
            subtotalExclTax: true,
            taxAmount: true,
            tulipInsuranceAmount: true,
            billingSnapshot: true,
            currency: true,
            startDate: true,
            endDate: true,
            dailyMileageAllowanceKm: true,
            mileageRatePerKm: true,
            pickedUpAt: true,
            returnedAt: true,
            status: true,
          },
          with: {
            store: {
              columns: { id: true, name: true, address: true, email: true, phone: true, settings: true, theme: true, logoUrl: true, darkLogoUrl: true },
            },
            customer: {
              columns: {
                customerType: true,
                firstName: true,
                lastName: true,
                companyName: true,
                companyNumber: true,
                companyNumberScheme: true,
                vatNumber: true,
                address: true,
                city: true,
                postalCode: true,
                country: true,
                email: true,
                phone: true,
              },
            },
            items: {
              columns: {
                id: true,
                productId: true,
                quantity: true,
                unitPrice: true,
                totalPrice: true,
                taxRate: true,
                taxAmount: true,
                priceExclTax: true,
                totalExclTax: true,
                productSnapshot: true,
              },
            },
          },
        },
      },
    });

    if (!payment) return skipped("payment_not_found");
    const isPendingTwintRental = options.allowPendingTwintRental &&
      payment.status === "pending" && payment.type === "rental" && payment.method === "twint" &&
      payment.currency === "CHF" && ["ongoing", "completed"].includes(lockedReservation.status);
    const isPendingTransferRental = options.allowPendingTransferRental &&
      isOpenTransferRental(payment) &&
      ["confirmed", "ongoing", "completed"].includes(lockedReservation.status);
    if (
      (payment.status !== "completed" && !isPendingTwintRental && !isPendingTransferRental &&
        !(payment.type === "rental" && payment.status === "pending" && lockedReservation.status === "completed") &&
        !(options.allowPendingAdjustment && payment.status === "pending" && payment.type === "adjustment")) ||
      payment.stripeRefundId !== null ||
      payment.refundOfPaymentId !== null ||
      !REVENUE_PAYMENT_TYPES.has(payment.type) ||
      Number(payment.amount) <= 0
    ) {
      return skipped("payment_not_eligible");
    }

    const [existingLink] = await tx
      .select({ invoiceId: invoicePayments.invoiceId })
      .from(invoicePayments)
      .where(eq(invoicePayments.paymentId, payment.id))
      .limit(1);
    if (existingLink) return skipped("already_invoiced");

    const additionalIds = payment.type === "adjustment"
      ? [...new Set(options.additionalPendingAdjustmentIds ?? [])].filter((id) => id !== payment.id)
      : [];
    const additionalCandidates = additionalIds.length
      ? await tx
          .select({
            id: payments.id,
            reservationId: payments.reservationId,
            amount: payments.amount,
            type: payments.type,
            status: payments.status,
            notes: payments.notes,
            currency: payments.currency,
            stripeRefundId: payments.stripeRefundId,
            refundOfPaymentId: payments.refundOfPaymentId,
          })
          .from(payments)
          .where(inArray(payments.id, additionalIds))
          .for("update")
      : [];
    const additionalLinked = additionalCandidates.length
      ? await tx
          .select({ paymentId: invoicePayments.paymentId })
          .from(invoicePayments)
          .where(inArray(invoicePayments.paymentId, additionalCandidates.map((row) => row.id)))
      : [];
    const additionalPayments = additionalCandidates.filter(
      (row) =>
        row.reservationId === payment.reservation.id &&
        row.type === "adjustment" &&
        row.status === "pending" &&
        row.stripeRefundId === null &&
        row.refundOfPaymentId === null &&
        Number(row.amount) > 0 &&
        (row.currency ?? payment.currency) === payment.currency &&
        !additionalLinked.some((link) => link.paymentId === row.id),
    );

    const [legalProfile] = await tx
      .select({
        legalName: storeLegalProfiles.legalName,
        legalForm: storeLegalProfiles.legalForm,
        companyNumber: storeLegalProfiles.companyNumber,
        companyNumberScheme: storeLegalProfiles.companyNumberScheme,
        siret: storeLegalProfiles.siret,
        vatNumber: storeLegalProfiles.vatNumber,
        rcsCity: storeLegalProfiles.rcsCity,
        shareCapital: storeLegalProfiles.shareCapital,
        registeredAddress: storeLegalProfiles.registeredAddress,
        registeredAddressComplement: storeLegalProfiles.registeredAddressComplement,
        registeredPostalCode: storeLegalProfiles.registeredPostalCode,
        registeredCity: storeLegalProfiles.registeredCity,
        country: storeLegalProfiles.country,
        invoicingEnabled: storeLegalProfiles.invoicingEnabled,
      })
      .from(storeLegalProfiles)
      .where(eq(storeLegalProfiles.storeId, payment.reservation.storeId))
      .limit(1);
    if (!legalProfile?.invoicingEnabled) {
      log.info({
        invoicing: { event: "generation_skipped", paymentId, reason: "invoicing_disabled" },
      });
      return skipped("invoicing_disabled");
    }

    if (payment.type === "rental") {
      if (payment.status === "completed") {
        const linked = await attachTwintRentalReceipt(tx, payment.reservation.storeId, payment.reservation.id, payment.id, Number(payment.amount));
        if (linked) return skipped("already_invoiced");
      }
      if (payment.status === "pending" && payment.method === "twint") {
        const [twintRequest] = await tx.select({ id: payments.id }).from(payments)
          .where(and(twintRentalRequestFilter(payment.reservation.id), eq(payments.id, payment.id))).limit(1);
        if (!twintRequest) return skipped("payment_not_eligible");
        const [existingRentalInvoice] = await tx
          .select({ id: invoices.id })
          .from(invoices)
          .innerJoin(invoicePayments, eq(invoicePayments.invoiceId, invoices.id))
          .innerJoin(payments, eq(payments.id, invoicePayments.paymentId))
          .where(and(
            eq(invoices.reservationId, payment.reservation.id),
            eq(invoices.type, "invoice"),
            eq(payments.reservationId, payment.reservation.id),
            eq(payments.type, "rental"),
          )).limit(1);
        if (existingRentalInvoice) return skipped("already_invoiced");
        const [completedRentalPayment] = await tx.select({ id: payments.id })
          .from(payments)
          .where(and(
            eq(payments.reservationId, payment.reservation.id),
            eq(payments.type, "rental"),
            eq(payments.status, "completed"),
            isNull(payments.refundOfPaymentId),
            isNull(payments.stripeRefundId),
          )).limit(1);
        if (completedRentalPayment) return skipped("payment_not_eligible");
      }
    }

    const [firstInvoice] = await tx
      .select({ id: invoices.id })
      .from(invoices)
      .where(and(eq(invoices.reservationId, payment.reservation.id), eq(invoices.type, "invoice")))
      .limit(1);
    // Fuer die ART der Rechnung zaehlt nicht, ob schon irgendeine Rechnung
    // existiert, sondern ob schon eine aus einer MIETZAHLUNG existiert.
    // Nur bei einer Mietzahlung ist das ueberhaupt die Frage: alles andere
    // ist ohnehin eine Nachbelastung. Die Vertragserzeugung in
    // `tryGenerateInvoiceForPayment` haengt dagegen weiter an `firstInvoice`
    // — das ist bewusst getrennt, sie ist eine Frage der Reihenfolge.
    const [rentalInvoice] = payment.type === "rental"
      ? await tx
          .select({ id: invoices.id })
          .from(invoices)
          .innerJoin(invoicePayments, eq(invoicePayments.invoiceId, invoices.id))
          .innerJoin(payments, eq(payments.id, invoicePayments.paymentId))
          .where(and(
            eq(invoices.reservationId, payment.reservation.id),
            eq(invoices.type, "invoice"),
            eq(payments.reservationId, payment.reservation.id),
            eq(payments.type, "rental"),
          ))
          .limit(1)
      : [];
    const issueAt = payment.paidAt ?? payment.createdAt;
    const issueDate = formatStoreDate(
      issueAt,
      payment.reservation.store.settings?.timezone,
      "yyyy-MM-dd",
      "en",
    );
    const number = await claimInvoiceNumber(
      tx,
      payment.reservation.storeId,
      "invoice",
      Number(issueDate.slice(0, 4)),
    );
    const currency =
      payment.currency ??
      reservationCurrency(payment.reservation.currency, payment.reservation.store.settings);
    const sellerIdentity = getElvisInvoiceIdentity(legalProfile.legalName, legalProfile.country, payment.reservation.store);
    const sellerAddress = sellerIdentity?.address;
    const snapshots = buildInvoiceSnapshots(
      {
        reservation: payment.reservation,
        items: payment.reservation.items,
        store: payment.reservation.store,
        legalProfile: {
          ...legalProfile,
          ...(sellerIdentity ? { legalName: sellerIdentity.legalName } : {}),
          ...(sellerAddress ? {
            registeredAddress: sellerAddress.address,
            registeredAddressComplement: sellerAddress.addressComplement,
            registeredPostalCode: sellerAddress.postalCode,
            registeredCity: sellerAddress.city,
            country: sellerAddress.country,
          } : {}),
        },
        // Billed under the identity frozen at booking; contact and address
        // stay those on file at issue time.
        customer: {
          ...payment.reservation.customer,
          ...resolveReservationBilling(payment.reservation, payment.reservation.customer),
        },
      },
      {
        number,
        issueDate,
        type: "invoice",
        currency,
        amountInclTax: payment.amount,
        ...(payment.type === "adjustment" && payment.notes ? { chargeDescription: payment.notes } : {}),
        ...(additionalPayments.length > 0
          ? {
              additionalCharges: additionalPayments.map((row) => ({
                chargeKind: "adjustment" as const,
                amountInclTax: row.amount,
                ...(row.notes ? { description: row.notes } : {}),
              })),
            }
          : {}),
        // Post-return charges are their own supply — a dedicated line, not a
        // pro-rata slice of the rental lines.
        ...(payment.type === "damage" ||
        payment.type === "adjustment" ||
        payment.type === "deposit_capture"
          ? { chargeKind: payment.type }
          : {}),
      },
    );

    const [activeSuperPdp] = await tx
      .select({ id: storeIntegrations.id })
      .from(storeIntegrations)
      .where(
        and(
          eq(storeIntegrations.storeId, payment.reservation.storeId),
          eq(storeIntegrations.providerKey, "superpdp"),
          eq(storeIntegrations.enabled, true),
          eq(storeIntegrations.status, "active"),
        ),
      )
      .limit(1);
    const transmissionStatus =
      activeSuperPdp && ["FR", "BE"].includes(legalProfile.country) ? "pending" : "not_applicable";
    // Switzerland is multilingual; this single-store deployment is configured
    // for German (Switzerland), so Swiss invoice PDFs use the German template.
    const locale = legalProfile.country === "CH" ? "de" : getLocaleFromCountry(legalProfile.country);
    const invoiceLogo = await getPdfStoreLogo(payment.reservation.store);

    // Schweizer QR-Zahlteil. Drei Bedingungen, jede aus einem eigenen Grund:
    //
    // 1. Nur fuer Rechnungen, nicht fuer Gutschriften: eine Gutschrift wird
    //    nicht bezahlt, das Geld laeuft in die andere Richtung. Der
    //    Gutschrift-Pfad weiter unten reicht `qrZahlteilDataUrl` gar nicht.
    // 2. Nur fuer OFFENE Forderungen -- `brauchtZahlteil()` entscheidet das
    //    und traegt die Begruendung samt Statusliste (dort nachlesen, nicht
    //    hier nachbauen).
    // 3. Liefert null, sobald Empfaengerangaben oder IBAN fehlen -- dann
    //    entsteht die Rechnung unveraendert, nur ohne Zahlteil.
    const zahlteilNoetig = brauchtZahlteil(payment.status);
    const qrZahlteilDataUrl = !zahlteilNoetig ? null : await renderQrZahlteilDataUrl({
      number,
      currency,
      amountInclTax: snapshots.totals.totalInclTax,
      seller: {
        legalName: snapshots.seller.legalName,
        address: snapshots.seller.address,
        paymentDetails: snapshots.seller.paymentDetails,
      },
      // Der Kaeufer-Schnappschuss ist schon alles-oder-nichts: `address` ist
      // null, sobald Strasse, PLZ oder Ort fehlen (siehe `toBuyerSnapshot`).
      // Bei Elvis trifft das auf die grosse Mehrheit der Kunden zu; das Feld
      // bleibt dann leer und wird von Hand ausgefuellt.
      debtor: snapshots.buyer.address
        ? {
            name:
              snapshots.buyer.customerType === "business" && snapshots.buyer.companyName
                ? snapshots.buyer.companyName
                : `${snapshots.buyer.firstName} ${snapshots.buyer.lastName}`.trim(),
            address: snapshots.buyer.address,
          }
        : null,
    });

    const pdfBuffer = await renderToBuffer(
      InvoiceDocument({
        type: "invoice",
        qrZahlteilDataUrl,
        number,
        issueDate,
        currency,
        locale,
        primaryColor: payment.reservation.store.theme?.primaryColor,
        logoUrl: invoiceLogo,
        seller: snapshots.seller,
        buyer: snapshots.buyer,
        lines: snapshots.lines,
        vatBreakdown: snapshots.vatBreakdown,
        totals: snapshots.totals,
        processingRule: snapshots.processingRule,
        payment: {
          method: payment.method,
          paidAt: payment.paidAt,
          amount: additionalPayments.length > 0 ? snapshots.totals.totalInclTax : payment.amount,
        },
        rentalPeriod: {
          timezone: payment.reservation.store.settings?.timezone,
          agreedStart: payment.reservation.startDate,
          agreedEnd: payment.reservation.endDate,
          dailyMileageAllowanceKm: payment.reservation.dailyMileageAllowanceKm,
          mileageRatePerKm: payment.reservation.mileageRatePerKm,
          actualStart: payment.reservation.pickedUpAt,
          actualEnd: payment.reservation.returnedAt,
        },
      }),
    );

    const documentId = nanoid();
    const invoiceId = nanoid();
    await tx.insert(documents).values({
      id: documentId,
      reservationId: payment.reservation.id,
      type: "invoice",
      number,
      fileName: `${locale === "fr" ? "facture" : locale === "de" ? "rechnung" : "invoice"}-${number}.pdf`,
      fileUrl: `data:application/pdf;base64,${pdfBuffer.toString("base64")}`,
    });
    const kind = invoiceKindForPayment({
      paymentType: payment.type,
      hasRentalInvoice: Boolean(rentalInvoice),
    });
    await tx.insert(invoices).values({
      id: invoiceId,
      storeId: payment.reservation.storeId,
      reservationId: payment.reservation.id,
      customerId: payment.reservation.customerId,
      type: "invoice",
      kind,
      number,
      issueDate,
      currency,
      sellerSnapshot: snapshots.seller,
      buyerSnapshot: snapshots.buyer,
      lines: snapshots.lines,
      vatBreakdown: snapshots.vatBreakdown,
      totalExclTax: snapshots.totals.totalExclTax,
      totalTax: snapshots.totals.totalTax,
      totalInclTax: snapshots.totals.totalInclTax,
      en16931Snapshot: snapshots.en16931,
      documentId,
      processingRule: snapshots.processingRule,
      transmissionStatus,
      nextAttemptAt: transmissionStatus === "pending" ? new Date() : null,
    });
    await tx.insert(invoicePayments).values({
      id: nanoid(),
      invoiceId,
      paymentId: payment.id,
    });
    for (const row of additionalPayments) {
      await tx.insert(invoicePayments).values({ id: nanoid(), invoiceId, paymentId: row.id });
    }

    return {
      status: "generated",
      invoiceId,
      documentId,
      number,
      reservationId: payment.reservation.id,
      kind,
      isFirstInvoice: !firstInvoice,
    };
  }, { isolationLevel: "read committed" });
}

async function tryGenerateInitialContract(reservationId: string, source: string): Promise<void> {
  try {
    await generateContract({ reservationId });
  } catch (error) {
    log.error(
      "invoicing",
      `contract generation failed (${source}): ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

export async function tryGenerateInvoiceForPayment(
  paymentId: string,
  source: string,
  options: InvoiceGenerationOptions = {},
): Promise<InvoiceGenerationResult> {
  try {
    // A test reservation gets no invoice, no number, no transmission. Where the
    // store's confirmation would attach documents, its contract is generated
    // (watermarked) for the attachment alone.
    const [testPayment] = await db
      .select({ reservationId: reservations.id, storeId: reservations.storeId })
      .from(payments)
      .innerJoin(reservations, eq(reservations.id, payments.reservationId))
      .where(and(eq(payments.id, paymentId), eq(reservations.isTest, true)))
      .limit(1);
    if (testPayment) {
      if (await isStoreInvoiceGenerationEnabled(testPayment.storeId)) {
        await tryGenerateInitialContract(testPayment.reservationId, source);
      }
      log.info({
        invoicing: { event: "trigger_skipped", paymentId, source, reason: "test_reservation" },
      });
      return skipped("test_reservation");
    }

    const eligibility = await getPaymentInvoiceGenerationEligibility(paymentId);
    if (!eligibility.enabled) {
      log.info({
        invoicing: { event: "trigger_skipped", paymentId, source, reason: eligibility.reason },
      });
      return skipped(eligibility.reason);
    }
    const result = await generateInvoiceForPayment(paymentId, options);
    if (result.status !== "generated") return result;

    // Immediate transmission for connected stores (fire-and-forget; the cron
    // queue stays the retry path). fr:212 e-reporting is posted after a
    // successful send, once Super PDP has assigned the invoice an id.
    void tryTransmitInvoiceNow(result.invoiceId);

    if (result.isFirstInvoice) {
      await tryGenerateInitialContract(result.reservationId, source);
    }

    return result;
  } catch (error) {
    log.error(
      "invoicing",
      `invoice generation failed (${source}): ${error instanceof Error ? error.message : String(error)}`,
    );
    return skipped("generation_failed");
  }
}

export interface RefundInvoiceContext {
  originalPaymentId: string;
  refundPaymentId: string;
}

export async function generateCreditNoteForRefund(
  context: RefundInvoiceContext,
  /** What the caller expects the refund to be; the note's amount is the refund row's own. */
  expectedAmount: string | number,
): Promise<InvoiceGenerationResult> {
  return db.transaction(async (tx) => {
    const lockedPaymentIds = [context.originalPaymentId, context.refundPaymentId].sort();
    for (const paymentId of lockedPaymentIds) {
      await tx
        .select({ id: payments.id })
        .from(payments)
        .where(eq(payments.id, paymentId))
        .for("update");
    }

    const refundPayment = await tx.query.payments.findFirst({
      where: eq(payments.id, context.refundPaymentId),
      columns: {
        id: true,
        amount: true,
        type: true,
        method: true,
        status: true,
        stripeRefundId: true,
        stripePaymentIntentId: true,
        stripeCheckoutSessionId: true,
        stripeChargeId: true,
        stripeAccountId: true,
        refundOfPaymentId: true,
        currency: true,
        paidAt: true,
        createdAt: true,
        reservationId: true,
      },
      with: {
        reservation: {
          columns: {
            id: true,
            storeId: true,
            customerId: true,
            deliveryFee: true,
            discountAmount: true,
            subtotalExclTax: true,
            taxAmount: true,
            tulipInsuranceAmount: true,
            billingSnapshot: true,
            currency: true,
            startDate: true,
            endDate: true,
            dailyMileageAllowanceKm: true,
            mileageRatePerKm: true,
            pickedUpAt: true,
            returnedAt: true,
          },
          with: {
            store: {
              columns: { id: true, name: true, address: true, email: true, phone: true, settings: true, theme: true, logoUrl: true, darkLogoUrl: true },
            },
            customer: {
              columns: {
                customerType: true,
                firstName: true,
                lastName: true,
                companyName: true,
                companyNumber: true,
                companyNumberScheme: true,
                vatNumber: true,
                address: true,
                city: true,
                postalCode: true,
                country: true,
                email: true,
                phone: true,
              },
            },
            items: {
              columns: {
                id: true,
                productId: true,
                quantity: true,
                unitPrice: true,
                totalPrice: true,
                taxRate: true,
                taxAmount: true,
                priceExclTax: true,
                totalExclTax: true,
                productSnapshot: true,
              },
            },
          },
        },
      },
    });
    const originalPayment = await tx.query.payments.findFirst({
      where: eq(payments.id, context.originalPaymentId),
      columns: {
        id: true,
        type: true,
        stripeRefundId: true,
        stripePaymentIntentId: true,
        stripeCheckoutSessionId: true,
        stripeChargeId: true,
        stripeAccountId: true,
        refundOfPaymentId: true,
        reservationId: true,
      },
    });

    if (!refundPayment || !originalPayment) return skipped("payment_not_found");
    // Told apart by the repo's rule (`isStripeRefundRow`): the original is money received,
    // whatever refund id the oldest webhooks stamped on it; the row the note is for is a
    // refund of it, a Stripe refund row (linked to it, or older with no link) or a refund
    // given by hand linked to it, never an original payment.
    const originalIsReceipt =
      originalPayment.refundOfPaymentId === null && !isStripeRefundRow(originalPayment);
    // An older Stripe refund row with no link gives back the one payment of its
    // reservation that holds its charge, on the same Stripe account: none, or several,
    // and no note is issued. A row with no account (written before rows carried one)
    // is taken to be on the account of the reservation's other rows of that charge,
    // when none of them names another: two accounts named, and no note is issued.
    let unlinkedOriginalIsTheCharge = false;
    if (isStripeRefundRow(refundPayment) && refundPayment.refundOfPaymentId === null) {
      const chargeRows = refundPayment.stripeChargeId
        ? await tx
            .select({
              id: payments.id,
              accountId: payments.stripeAccountId,
              isReceipt: sql<number>`${isPaymentReceiptSql()}`,
            })
            .from(payments)
            .where(
              and(
                eq(payments.reservationId, refundPayment.reservationId),
                eq(payments.stripeChargeId, refundPayment.stripeChargeId),
              ),
            )
        : [];
      const holders = chargeRows.filter((row) => Number(row.isReceipt) === 1);
      const accounts = new Set(
        [
          ...chargeRows.map((row) => row.accountId),
          refundPayment.stripeAccountId,
          originalPayment.stripeAccountId,
        ].filter((account): account is string => Boolean(account)),
      );
      unlinkedOriginalIsTheCharge =
        holders.length === 1 && holders[0]?.id === originalPayment.id && accounts.size <= 1;
    }
    const refundGivesOriginalBack = isStripeRefundRow(refundPayment)
      ? refundPayment.refundOfPaymentId === originalPayment.id || unlinkedOriginalIsTheCharge
      : !refundPayment.stripeRefundId && refundPayment.refundOfPaymentId === originalPayment.id;
    // The note's amount is the refund row's own; a caller expecting another refunds nothing.
    const refundAmount = refundPayment.amount;
    if (
      !REVENUE_PAYMENT_TYPES.has(originalPayment.type) ||
      !originalIsReceipt ||
      originalPayment.reservationId !== refundPayment.reservationId ||
      !["rental", "deposit_return"].includes(refundPayment.type) ||
      refundPayment.status !== "completed" ||
      !refundGivesOriginalBack ||
      Number(refundAmount) <= 0 ||
      Number(expectedAmount).toFixed(2) !== Number(refundAmount).toFixed(2)
    ) {
      return skipped("payment_not_eligible");
    }

    const [existingLink] = await tx
      .select({ invoiceId: invoicePayments.invoiceId })
      .from(invoicePayments)
      .where(eq(invoicePayments.paymentId, refundPayment.id))
      .limit(1);
    if (existingLink) return skipped("already_invoiced");

    const [originalInvoice] = await tx
      .select({
        id: invoices.id,
        number: invoices.number,
        issueDate: invoices.issueDate,
        seller: invoices.sellerSnapshot,
        buyer: invoices.buyerSnapshot,
        lines: invoices.lines,
        vatBreakdown: invoices.vatBreakdown,
        processingRule: invoices.processingRule,
        totalInclTax: invoices.totalInclTax,
      })
      .from(invoicePayments)
      .innerJoin(invoices, eq(invoicePayments.invoiceId, invoices.id))
      .where(and(eq(invoicePayments.paymentId, originalPayment.id), eq(invoices.type, "invoice")))
      .limit(1);
    if (!originalInvoice || Number(refundAmount) > Number(originalInvoice.totalInclTax)) {
      return skipped("payment_not_eligible");
    }

    const [legalProfile] = await tx
      .select({
        legalName: storeLegalProfiles.legalName,
        legalForm: storeLegalProfiles.legalForm,
        companyNumber: storeLegalProfiles.companyNumber,
        companyNumberScheme: storeLegalProfiles.companyNumberScheme,
        siret: storeLegalProfiles.siret,
        vatNumber: storeLegalProfiles.vatNumber,
        rcsCity: storeLegalProfiles.rcsCity,
        shareCapital: storeLegalProfiles.shareCapital,
        registeredAddress: storeLegalProfiles.registeredAddress,
        registeredAddressComplement: storeLegalProfiles.registeredAddressComplement,
        registeredPostalCode: storeLegalProfiles.registeredPostalCode,
        registeredCity: storeLegalProfiles.registeredCity,
        country: storeLegalProfiles.country,
        invoicingEnabled: storeLegalProfiles.invoicingEnabled,
      })
      .from(storeLegalProfiles)
      .where(eq(storeLegalProfiles.storeId, refundPayment.reservation.storeId))
      .limit(1);
    if (!legalProfile?.invoicingEnabled) {
      log.info({
        invoicing: {
          event: "credit_note_skipped",
          refundPaymentId: refundPayment.id,
          reason: "invoicing_disabled",
        },
      });
      return skipped("invoicing_disabled");
    }

    const issueAt = refundPayment.paidAt ?? refundPayment.createdAt;
    const issueDate = formatStoreDate(
      issueAt,
      refundPayment.reservation.store.settings?.timezone,
      "yyyy-MM-dd",
      "en",
    );
    const number = await claimInvoiceNumber(
      tx,
      refundPayment.reservation.storeId,
      "credit_note",
      Number(issueDate.slice(0, 4)),
    );
    const currency =
      refundPayment.currency ??
      reservationCurrency(
        refundPayment.reservation.currency,
        refundPayment.reservation.store.settings,
      );
    const precedingInvoice = {
      number: originalInvoice.number,
      issueDate: originalInvoice.issueDate,
    };
    const sellerIdentity = getElvisInvoiceIdentity(
      originalInvoice.seller.legalName,
      originalInvoice.seller.address.country,
      refundPayment.reservation.store,
    );
    const snapshots = buildCreditNoteSnapshots(
      {
        seller: sellerIdentity ? {
          ...originalInvoice.seller,
          legalName: sellerIdentity.legalName,
          address: sellerIdentity.address ?? originalInvoice.seller.address,
        } : originalInvoice.seller,
        buyer: originalInvoice.buyer,
        lines: originalInvoice.lines,
        vatBreakdown: originalInvoice.vatBreakdown,
        processingRule: originalInvoice.processingRule,
      },
      {
        reservation: refundPayment.reservation,
        items: refundPayment.reservation.items,
        store: refundPayment.reservation.store,
        legalProfile,
        customer: {
          ...refundPayment.reservation.customer,
          ...resolveReservationBilling(
            refundPayment.reservation,
            refundPayment.reservation.customer,
          ),
        },
      },
      {
        number,
        issueDate,
        type: "credit_note",
        currency,
        amountInclTax: Number(refundAmount).toFixed(2),
        precedingInvoice,
      },
    );

    const [activeSuperPdp] = await tx
      .select({ id: storeIntegrations.id })
      .from(storeIntegrations)
      .where(
        and(
          eq(storeIntegrations.storeId, refundPayment.reservation.storeId),
          eq(storeIntegrations.providerKey, "superpdp"),
          eq(storeIntegrations.enabled, true),
          eq(storeIntegrations.status, "active"),
        ),
      )
      .limit(1);
    const transmissionStatus =
      activeSuperPdp && ["FR", "BE"].includes(legalProfile.country) ? "pending" : "not_applicable";
    const locale = legalProfile.country === "CH" ? "de" : getLocaleFromCountry(legalProfile.country);
    const invoiceLogo = await getPdfStoreLogo(refundPayment.reservation.store);
    const pdfBuffer = await renderToBuffer(
      InvoiceDocument({
        type: "credit_note",
        number,
        issueDate,
        currency,
        locale,
        primaryColor: refundPayment.reservation.store.theme?.primaryColor,
        logoUrl: invoiceLogo,
        seller: snapshots.seller,
        buyer: snapshots.buyer,
        lines: snapshots.lines,
        vatBreakdown: snapshots.vatBreakdown,
        totals: snapshots.totals,
        processingRule: snapshots.processingRule,
        payment: {
          method: refundPayment.method,
          paidAt: refundPayment.paidAt,
          amount: Number(refundAmount).toFixed(2),
        },
        precedingInvoice,
        rentalPeriod: {
          timezone: refundPayment.reservation.store.settings?.timezone,
          agreedStart: refundPayment.reservation.startDate,
          agreedEnd: refundPayment.reservation.endDate,
          dailyMileageAllowanceKm: refundPayment.reservation.dailyMileageAllowanceKm,
          mileageRatePerKm: refundPayment.reservation.mileageRatePerKm,
          actualStart: refundPayment.reservation.pickedUpAt,
          actualEnd: refundPayment.reservation.returnedAt,
        },
      }),
    );

    const documentId = nanoid();
    const invoiceId = nanoid();
    await tx.insert(documents).values({
      id: documentId,
      reservationId: refundPayment.reservation.id,
      type: "invoice",
      number,
      fileName: `${locale === "fr" ? "avoir" : "credit-note"}-${number}.pdf`,
      fileUrl: `data:application/pdf;base64,${pdfBuffer.toString("base64")}`,
    });
    await tx.insert(invoices).values({
      id: invoiceId,
      storeId: refundPayment.reservation.storeId,
      reservationId: refundPayment.reservation.id,
      customerId: refundPayment.reservation.customerId,
      type: "credit_note",
      kind: "credit_note",
      number,
      issueDate,
      currency,
      sellerSnapshot: snapshots.seller,
      buyerSnapshot: snapshots.buyer,
      lines: snapshots.lines,
      vatBreakdown: snapshots.vatBreakdown,
      totalExclTax: snapshots.totals.totalExclTax,
      totalTax: snapshots.totals.totalTax,
      totalInclTax: snapshots.totals.totalInclTax,
      en16931Snapshot: snapshots.en16931,
      documentId,
      precedingInvoiceId: originalInvoice.id,
      processingRule: snapshots.processingRule,
      transmissionStatus,
      nextAttemptAt: transmissionStatus === "pending" ? new Date() : null,
    });
    await tx.insert(invoicePayments).values({
      id: nanoid(),
      invoiceId,
      paymentId: refundPayment.id,
    });

    return {
      status: "generated",
      invoiceId,
      documentId,
      number,
      reservationId: refundPayment.reservation.id,
      kind: "credit_note",
      // Eine Gutschrift hat immer eine Vorrechnung, ist also nie die erste.
      isFirstInvoice: false,
    };
  });
}

export async function tryGenerateCreditNoteForRefund(
  context: RefundInvoiceContext,
  refundAmount: string | number,
  source: string,
): Promise<InvoiceGenerationResult> {
  try {
    const eligibility = await getPaymentInvoiceGenerationEligibility(context.refundPaymentId);
    if (!eligibility.enabled) {
      log.info({
        invoicing: {
          event: "credit_note_trigger_skipped",
          refundPaymentId: context.refundPaymentId,
          source,
          reason: eligibility.reason,
        },
      });
      return skipped(eligibility.reason);
    }
    const result = await generateCreditNoteForRefund(context, refundAmount);
    if (result.status === "generated") {
      void tryTransmitInvoiceNow(result.invoiceId);
    }
    return result;
  } catch (error) {
    log.error(
      "invoicing",
      `credit note generation failed (${source}): ${error instanceof Error ? error.message : String(error)}`,
    );
    return skipped("generation_failed");
  }
}
