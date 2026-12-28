"use server";

import { revalidatePath } from "next/cache";

import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";

import { db, reservationActivity, reservations, verificationCodes } from "@louez/db";
import { hasPermission, quoteExpiresAtFrom } from "@louez/utils";

import { dispatchCustomerNotification } from "@/lib/notifications/customer-dispatcher";
import { getCurrentStore, getCurrentStoreRole } from "@/lib/store-context";
import { getStorefrontUrl } from "@/lib/storefront-url";
import { log } from "@/lib/evlog";

/**
 * Ein Angebot erneut aussenden — die 24-Stunden-Frist laeuft von vorn.
 *
 * Gedacht fuer ein abgelaufenes Angebot, geht aber auch bei einem offenen
 * (dann verlaengert es die Frist). Was es NICHT tut: Bestand wegnehmen oder
 * den Vertrag bestaetigen. Es bleibt ein Angebot; nur die Uhr ist neu.
 *
 * Die WHERE-Bedingung haelt `status = "quote"` fest, damit ein Angebot, das
 * zwischen Laden und Schreiben angenommen oder abgelehnt wurde, nicht wieder
 * in den Angebotszustand zurueckgedreht wird.
 */
export async function resendQuote(reservationId: string) {
  const [store, role] = await Promise.all([getCurrentStore(), getCurrentStoreRole()]);
  if (!store || !role || !hasPermission(role, "write")) {
    return { error: "errors.unauthorized" as const };
  }

  const reservation = await db.query.reservations.findFirst({
    where: and(eq(reservations.id, reservationId), eq(reservations.storeId, store.id)),
    with: { customer: true, items: true },
  });
  if (!reservation) return { error: "errors.reservationNotFound" as const };
  if (reservation.status !== "quote") return { error: "errors.invalidStatus" as const };
  if (!reservation.customer?.email) return { error: "errors.customerEmailMissing" as const };

  const neueFrist = quoteExpiresAtFrom(new Date());

  const result = await db
    .update(reservations)
    .set({ quoteExpiresAt: neueFrist, updatedAt: new Date() })
    .where(
      and(
        eq(reservations.id, reservationId),
        eq(reservations.storeId, store.id),
        eq(reservations.status, "quote"),
      ),
    );
  if ((result[0]?.affectedRows ?? 0) === 0) {
    return { error: "errors.invalidStatus" as const };
  }

  // Frischer Zugangsschluessel, wie beim ersten Versand. Der alte bleibt
  // gueltig, bis er selbst ablaeuft; beide fuehren auf dieselbe Buchung.
  const token = nanoid(64);
  await db.insert(verificationCodes).values({
    id: nanoid(),
    email: reservation.customer.email,
    storeId: store.id,
    code: "",
    type: "instant_access",
    token,
    reservationId,
    expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    createdAt: new Date(),
  });

  await dispatchCustomerNotification("customer_quote_sent", {
    store: {
      id: store.id,
      name: store.name,
      logoUrl: store.logoUrl,
      darkLogoUrl: store.darkLogoUrl,
      email: store.email,
      phone: store.phone,
      address: store.address,
      theme: store.theme,
      settings: store.settings,
      emailSettings: store.emailSettings,
      customerNotificationSettings: store.customerNotificationSettings,
    },
    customer: {
      id: reservation.customer.id,
      firstName: reservation.customer.firstName,
      lastName: reservation.customer.lastName,
      email: reservation.customer.email,
      phone: reservation.customer.phone,
    },
    reservation: {
      id: reservationId,
      number: reservation.number,
      startDate: reservation.startDate,
      endDate: reservation.endDate,
      totalAmount: Number.parseFloat(reservation.totalAmount),
      subtotalAmount: Number.parseFloat(reservation.subtotalAmount),
      depositAmount: Number.parseFloat(reservation.depositAmount),
    },
    items: reservation.items.map((item) => ({
      name: item.productSnapshot.name,
      quantity: item.quantity,
      unitPrice: Number.parseFloat(item.unitPrice),
      totalPrice: Number.parseFloat(item.totalPrice),
    })),
    reservationUrl: getStorefrontUrl(store.slug, `/r/${reservationId}?token=${token}`),
  }).catch((error) => {
    // Die Frist steht bereits neu in der Datenbank. Ein Mailfehler darf sie
    // nicht zuruecknehmen, sonst waere das Angebot offen ohne Nachricht beim
    // Kunden oder umgekehrt — gemeldet wird er, zurueckgedreht nicht.
    log.error("reservation", `quote resend email failed (${reservationId}): ${String(error)}`);
  });

  await db.insert(reservationActivity).values({
    id: nanoid(),
    reservationId,
    activityType: "quote_resent",
    metadata: { source: "dashboard_quotes", quoteExpiresAt: neueFrist.toISOString() },
    createdAt: new Date(),
  });

  revalidatePath("/dashboard/quotes");
  revalidatePath(`/dashboard/reservations/${reservationId}`);
  return { success: true as const, quoteExpiresAt: neueFrist.toISOString() };
}
