import "server-only";

import {
  getCustomerSession,
  getReservationCustomerSession,
  type CustomerSession,
} from "@/lib/customer-auth/session";
import { buildLoginPath } from "@/lib/customer-auth/util.account-redirect";
import { storefrontRedirect } from "@/lib/storefront-url";

interface StoreRef {
  id: string;
  slug: string;
}

/**
 * The signed-in customer of the store, or a redirect to the login page that
 * comes back to `redirectPath` once the code is verified.
 */
export const requireCustomerSession = async (
  store: StoreRef,
  redirectPath: string,
  /** Elvis: auf einer Buchungsseite gilt auch die Sitzung aus dem Buchungslink. */
  reservationId?: string,
): Promise<CustomerSession> => {
  const session = reservationId
    ? await getReservationCustomerSession(store.id, reservationId)
    : await getCustomerSession(store.id);
  if (session) return session;

  storefrontRedirect(store.slug, buildLoginPath({ redirect: redirectPath }));
};
