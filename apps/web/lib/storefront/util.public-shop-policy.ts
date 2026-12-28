import { getStorefrontStorePath } from "../utils/util.storefront-chrome";

/**
 * Closing the built-in shop to the public.
 *
 * Elvis rents through its own website: the website's form asks for the
 * address and the driving licence, the built-in shop does not. As long as
 * the shop's own pages answer, anyone who knows the booking host can book
 * past that form. So the shop pages redirect to the website, and only the
 * pages a customer reaches through a link we sent them stay open.
 *
 * The switch is `NEXT_PUBLIC_WEBSITE_URL`. Without it nothing closes: an
 * instance that has no website of its own must stay usable as a shop.
 */

/** Shop pages: the public storefront a visitor could browse and book from. */
const CLOSED_PATHS = [
  "/",
  "/catalog",
  "/product",
  "/rental",
  "/rental-request",
  "/about",
  "/contact",
  "/embed",
  "/checkout",
] as const;

/**
 * Open regardless of the list above, because a customer is sent here by a
 * link or by Stripe. Checked before CLOSED_PATHS, so a child of a closed
 * page can stay open: `/checkout/return` is where Stripe sends the
 * customer back, while `/checkout` itself is the shop's own order form.
 */
const OPEN_PATHS = [
  // Return targets after a payment or a deposit authorisation.
  "/checkout/return",
  "/checkout/success",
  "/checkout/cancelled",
  // The customer's own area, including the "Zu meinen Mieten" login.
  "/account",
  // One reservation, reached from the mail we sent.
  "/pay",
  "/authorize-deposit",
  "/confirmation",
  // `/r/{id}?token=…` is the auto-login link in every customer mail.
  "/r",
  // Hand-over, self-service and regular-customer forms, each behind a token.
  "/rental-intake",
  "/eigenstaendige-anmietung",
  "/stammkundenmiete",
  // Elvis (elvis.19): die Rueckgabe durch den Kunden, hinter einem Token.
  "/rueckgabe",
  // Legally required pages, and the review link from the thank-you mail.
  "/legal",
  "/terms",
  "/review",
  // Served by their own route handlers, not by the shop: the API the
  // website calls, and the files the website shows its category images from.
  "/api",
  "/files",
] as const;

const matches = (storePath: string, candidate: string): boolean =>
  candidate === "/"
    ? storePath === "/"
    : storePath === candidate || storePath.startsWith(`${candidate}/`);

/**
 * Is this storefront path part of the shop that is closed to the public?
 *
 * `storePath` is the path as the store sees it: no host prefix, no proxy
 * slug. Anything not on either list stays open — a page added later must
 * be closed deliberately, not by accident.
 */
export const isPublicShopPathClosed = (storePath: string): boolean => {
  const path = getStorefrontStorePath(storePath);

  if (OPEN_PATHS.some((open) => matches(path, open))) {
    return false;
  }

  return CLOSED_PATHS.some((closed) => matches(path, closed));
};
