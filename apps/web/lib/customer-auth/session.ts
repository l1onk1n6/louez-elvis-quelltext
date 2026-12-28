import "server-only";

import { createHash } from "node:crypto";
import { cache } from "react";

import { cookies } from "next/headers";

import { and, eq, gt, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";

import { customerSessions, db, stores } from "@louez/db";

import {
  CUSTOMER_SESSION_COOKIE,
  CUSTOMER_SESSION_DURATION_MS,
  RESERVATION_SESSION_COOKIE,
  buildCustomerSessionCookie,
  type CustomerSessionCookie,
} from "@/lib/customer-auth/cookie";

/**
 * Elvis (Wanderung 0104): `customer_sessions.token` steht nur als SHA-256 in
 * der Datenbank, das Cookie traegt den Klartext. v3 suchte den Klartext --
 * ohne dies waeren nach dem Wechsel alle Kunden abgemeldet und neue Sitzungen
 * wieder im Klartext gespeichert.
 */
export const hashSessionToken = (token: string): string =>
  "sha256:" + createHash("sha256").update(token).digest("hex");

type SessionCustomer = NonNullable<Awaited<ReturnType<typeof db.query.customers.findFirst>>>;

export interface CustomerSession {
  customerId: string;
  customer: SessionCustomer;
}

/**
 * Inserts a session row and returns the cookie to set. Route handlers apply
 * it on their `NextResponse`; server actions go through
 * `createCustomerSession`, which sets it on the request cookie store.
 */
export const issueCustomerSession = async (customerId: string): Promise<CustomerSessionCookie> => {
  const token = nanoid(32);
  const expiresAt = new Date(Date.now() + CUSTOMER_SESSION_DURATION_MS);

  await db.insert(customerSessions).values({ customerId, token: hashSessionToken(token), expiresAt });

  return buildCustomerSessionCookie(token, expiresAt);
};

/** Issues a separate cookie so a reservation link cannot replace an account login. */
export const issueReservationSession = async (
  customerId: string,
  reservationId: string,
  linkExpiresAt: Date,
): Promise<CustomerSessionCookie> => {
  const token = nanoid(32);
  const expiresAt = new Date(Math.min(linkExpiresAt.getTime(), Date.now() + CUSTOMER_SESSION_DURATION_MS));
  await db.insert(customerSessions).values({ customerId, reservationId, token: hashSessionToken(token), expiresAt });
  return buildCustomerSessionCookie(token, expiresAt, RESERVATION_SESSION_COOKIE);
};

/** Server-action variant: issues the session and sets the cookie. */
export const createCustomerSession = async (customerId: string): Promise<void> => {
  const cookie = await issueCustomerSession(customerId);
  const cookieStore = await cookies();
  cookieStore.set(cookie.name, cookie.value, cookie.options);
};

const readSessionFromCookie = async (
  storeId: string,
  reservationId?: string,
): Promise<CustomerSession | null> => {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(reservationId ? RESERVATION_SESSION_COOKIE : CUSTOMER_SESSION_COOKIE)?.value;
    if (!token) return null;

    const session = await db.query.customerSessions.findFirst({
      where: and(eq(customerSessions.token, hashSessionToken(token)), gt(customerSessions.expiresAt, new Date())),
      with: { customer: true },
    });

    // A session is only valid on the store its customer belongs to.
    if (!session || session.customer.storeId !== storeId || session.reservationId !== (reservationId ?? null)) return null;

    return { customerId: session.customer.id, customer: session.customer };
  } catch {
    return null;
  }
};

/**
 * The signed-in customer of `storeId`, or null. Memoised per request so the
 * layout, the page and a server action of one render share a single query.
 * Callers hold the id already (`getStoreBySlug`, oRPC `context.store.id`).
 */
export const getCustomerSession = cache(readSessionFromCookie);

export const getReservationCustomerSession = cache(async (storeId: string, reservationId: string) =>
  (await getCustomerSession(storeId)) ?? readSessionFromCookie(storeId, reservationId),
);

/** Alias for the layout and the checkout page: prefill and display the customer. */
export const getCustomerSessionForStore = getCustomerSession;

/**
 * Slug-based shim for callers that only know the slug (oRPC context, the
 * advisor chat route). Costs one extra store read; prefer the id variant.
 */
export const getCustomerSessionBySlug = async (
  storeSlug: string,
): Promise<CustomerSession | null> => {
  const store = await db.query.stores.findFirst({
    columns: { id: true },
    where: eq(stores.slug, storeSlug),
  });

  return store ? getCustomerSession(store.id) : null;
};

/** Deletes the session row and clears the cookie. No-op without a cookie. */
export const destroyCustomerSession = async (): Promise<void> => {
  const cookieStore = await cookies();
  const names = [CUSTOMER_SESSION_COOKIE, RESERVATION_SESSION_COOKIE];
  const tokens = names.flatMap((name) => {
    const cookie = cookieStore.get(name);
    return cookie ? [hashSessionToken(cookie.value)] : [];
  });
  if (tokens.length === 0) return;
  await db.delete(customerSessions).where(inArray(customerSessions.token, tokens));
  for (const name of names) cookieStore.delete(name);
};
