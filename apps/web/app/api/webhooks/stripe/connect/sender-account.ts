import type Stripe from "stripe";

// Elvis: which Stripe account sent a webhook event.
//
// A Connect platform's endpoint hears the events of its connected accounts, each
// naming its account (`event.account`). A direct-account install (Elvis: the
// deployment's secret key is the store's own Stripe account, no Connect) receives
// the events of that account itself, and Stripe sends those without
// `event.account`: the event was signed with this endpoint's secret and comes
// from the account that owns the deployment's key. So an event without an account
// was sent by the key's own account, and the handlers check that account exactly
// as they check a connected one: it must be the account the session's payment row
// records, or the store's (`checkoutSessionAccount`). A store on a real connected
// account (another id) stays refused (`connected_account_mismatch`); a platform's
// own events name no store's account and are not acted on (`account_unknown`).
// v2.3.1-elvis.13 had this path (route.ts «Direct-account installs receive these
// events without `event.account`»); v3 refused such events as
// `connected_account_missing`, leaving a paid booking pending with no PaymentIntent.

/** Reads the id of the account that owns the deployment's secret key. */
export type OwnAccountReader = () => Promise<string>;

/**
 * The account that sent the event: the connected account it names, else the
 * account that owns the deployment's key (`ownAccount`).
 */
export async function senderAccountId(
  event: { readonly account?: string | null },
  ownAccount: OwnAccountReader,
): Promise<string> {
  if (event.account) return event.account;
  const own = await ownAccount();
  if (!own || !own.startsWith("acct_")) {
    throw new Error("Stripe answered no account id for the deployment's key");
  }
  return own;
}

/**
 * The deployment key's own account, read once per key from Stripe (`GET
 * /v1/account`) and kept for the process. A failed read is not kept: the route
 * answers 5xx and Stripe sends the event again.
 */
export function cachedOwnAccount(
  stripe: () => Pick<Stripe, "accounts">,
  key: () => string | undefined,
): OwnAccountReader {
  let cached: { readonly key: string; readonly id: Promise<string> } | null = null;
  return () => {
    const current = key() ?? "";
    if (cached?.key !== current) {
      const id = stripe()
        .accounts.retrieve()
        .then((account) => account.id);
      id.catch(() => {
        if (cached?.id === id) cached = null;
      });
      cached = { key: current, id };
    }
    return cached.id;
  };
}
