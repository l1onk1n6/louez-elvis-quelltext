import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import { and, eq, gt, inArray } from "drizzle-orm";
import { env as authEnv } from "@louez/auth/env";
import { customerRentalSelfService, db, payments, products, reservations, type Transaction } from "@louez/db";

import { env } from "@/env";
import { log } from "@/lib/evlog";

import { generateInvoiceForPayment } from "./service";
import { findTwintInvoice, getTwintInvoiceBalance, twintRentalRequestFilter } from "./twint-rental-ledger";

// The store's own TWINT merchant link. TWINT_PAYMENT_URL overrides it; without
// that variable this value is used, so an instance that sets nothing keeps
// behaving exactly as before.
const TWINT_PAYMENT_URL_FALLBACK =
  "https://go.twint.ch/1/e/tw?tw=acq.PLATZHALTER"; // Platzhalter: echter TWINT-Haendlerlink von Elvis nicht veroeffentlicht

const twintPaymentUrl = () => env.TWINT_PAYMENT_URL?.trim() || TWINT_PAYMENT_URL_FALLBACK;
const paymentProofTtlMs = 30 * 60 * 1000;

type RentalScope = { id: string; storeId: string; customerId: string; productId: string; journeyId: string };
type PaymentLinkState =
  | { status: "unavailable" }
  | { status: "settled"; invoiceId: string | null }
  | { status: "ready"; url: string; purpose: string; amount: string; invoiceId: string };

function signPaymentProof(payload: string) {
  return createHmac("sha256", authEnv.AUTH_SECRET).update("louez:twint-payment:" + payload).digest("base64url");
}

function createPaymentProof(journeyId: string) {
  const payload = journeyId + "." + String(Date.now() + paymentProofTtlMs);
  return payload + "." + signPaymentProof(payload);
}

async function readPayableTwintRental(tx: Transaction, rental: RentalScope) {
  const [record] = await tx.select({ status: reservations.status, totalAmount: reservations.totalAmount }).from(reservations)
    .where(and(eq(reservations.id, rental.id), eq(reservations.storeId, rental.storeId), eq(reservations.customerId, rental.customerId)))
    .for("update");
  if (!record || !["ongoing", "completed"].includes(record.status)) return null;
  const [configured] = await tx.select({ id: customerRentalSelfService.id }).from(customerRentalSelfService)
    .where(and(eq(customerRentalSelfService.id, rental.journeyId), eq(customerRentalSelfService.storeId, rental.storeId),
            eq(customerRentalSelfService.reservationId, rental.id), eq(customerRentalSelfService.preferredPaymentMethod, "twint"),
      inArray(customerRentalSelfService.status, ["active", "completed", "extension_processing"]),
      gt(customerRentalSelfService.tokenExpiresAt, new Date())));
  return configured ? record : null;
}

export async function getTwintRentalPayment(rental: RentalScope, issueInvoice = false): Promise<PaymentLinkState> {
  if (issueInvoice) {
    try {
      const paymentId = await db.transaction(async (tx) => {
        const record = await readPayableTwintRental(tx, rental);
        if (!record) return null;
        const [payment] = await tx.select({ id: payments.id, amount: payments.amount }).from(payments)
          .where(and(twintRentalRequestFilter(rental.id), eq(payments.status, "pending"))).limit(1);
        return payment && Number(payment.amount) === Number(record.totalAmount) ? payment.id : null;
      }, { isolationLevel: "read committed" });
      if (paymentId) await generateInvoiceForPayment(paymentId, { allowPendingTwintRental: true });
    } catch (error) {
      log.error("invoicing", "TWINT rental invoice could not be created: " + String(error));
    }
  }
  const snapshot = await getTwintPaymentSnapshot(rental);
  if (snapshot.status !== "ready") return snapshot;
  return { ...snapshot, url: "/api/storefront/twint-pay/" + createPaymentProof(rental.journeyId) };
}

async function getTwintPaymentSnapshot(rental: RentalScope): Promise<PaymentLinkState> {
  return db.transaction(async (tx): Promise<PaymentLinkState> => {
    const record = await readPayableTwintRental(tx, rental);
    if (!record) return { status: "unavailable" };
    const match = await findTwintInvoice(tx, rental.storeId, rental.id);
    if (!match) return Number(record.totalAmount) === 0 ? { status: "settled", invoiceId: null } : { status: "unavailable" };
    if (match.invoice.customerId !== rental.customerId || Number(match.invoice.totalInclTax) !== Number(record.totalAmount)) {
      return { status: "unavailable" };
    }
    const { openCents } = await getTwintInvoiceBalance(tx, match.invoice);
    if (openCents === 0) return { status: "settled", invoiceId: match.invoice.id };
    const product = await tx.query.products.findFirst({
      where: and(eq(products.id, rental.productId), eq(products.storeId, rental.storeId)),
      columns: { id: true }, with: { category: { columns: { name: true } } },
    });
    const purpose = ["Miete", product?.category?.name.trim() || "Fahrzeug", match.invoice.number].join(" ");
    const amount = (openCents / 100).toFixed(2);
    const url = new URL(twintPaymentUrl());
    url.searchParams.set("trxInfo", purpose);
    url.searchParams.set("amount", amount);
    return { status: "ready", url: url.toString(), amount, purpose, invoiceId: match.invoice.id };
  }, { isolationLevel: "read committed" });
}

export async function resolveTwintPaymentTarget(proof: string): Promise<string | null> {
  const parsed = /^([A-Za-z0-9_-]{21})[.]([0-9]{13})[.]([A-Za-z0-9_-]{43})$/.exec(proof);
  if (!parsed || Number(parsed[2]) <= Date.now()) return null;
  const [, journeyId, expiry, provided] = parsed;
  const expected = signPaymentProof(journeyId + "." + expiry);
  if (!timingSafeEqual(Buffer.from(provided!), Buffer.from(expected))) return null;
  const journey = await db.query.customerRentalSelfService.findFirst({
    where: eq(customerRentalSelfService.id, journeyId!),
    columns: { id: true, reservationId: true, storeId: true, customerId: true, productId: true, status: true, tokenExpiresAt: true },
  });
  if (!journey?.reservationId || journey.tokenExpiresAt.getTime() <= Date.now() ||
      !["active", "completed", "extension_processing"].includes(journey.status)) return null;
  const payment = await getTwintPaymentSnapshot({ ...journey, id: journey.reservationId, journeyId: journey.id });
  return payment.status === "ready" ? payment.url : null;
}

export type TwintRentalPayment = PaymentLinkState;
