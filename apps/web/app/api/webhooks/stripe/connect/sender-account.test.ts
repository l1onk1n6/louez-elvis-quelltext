import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { cachedOwnAccount, senderAccountId } from "./sender-account";

// Elvis: the account that sent a Connect webhook event. An event naming a
// connected account is that account's; one naming none (a direct-account
// install) is the deployment key's own account, read once per key.

describe("senderAccountId", () => {
  test("an event naming its account: that account, the key's is not read", async () => {
    let reads = 0;
    const own = async () => {
      reads += 1;
      return "acct_own";
    };
    assert.equal(await senderAccountId({ account: "acct_connected" }, own), "acct_connected");
    assert.equal(reads, 0);
  });

  test("an event naming none: the key's own account", async () => {
    assert.equal(await senderAccountId({}, async () => "acct_own"), "acct_own");
    assert.equal(await senderAccountId({ account: null }, async () => "acct_own"), "acct_own");
  });

  test("an answer that is not an account id: refused, the route answers 5xx", async () => {
    await assert.rejects(senderAccountId({}, async () => ""));
    await assert.rejects(senderAccountId({}, async () => "cus_123"));
  });
});

describe("cachedOwnAccount", () => {
  const fakeStripe = (answers: Array<string | Error>) => {
    const asked: number[] = [];
    const stripe = {
      accounts: {
        retrieve: async () => {
          asked.push(1);
          const answer = answers.shift();
          if (answer instanceof Error || answer === undefined) throw answer ?? new Error("none");
          return { id: answer };
        },
      },
    };
    return { stripe: () => stripe as never, asked };
  };

  test("read once per key", async () => {
    const { stripe, asked } = fakeStripe(["acct_a", "acct_b"]);
    let key = "sk_test_1";
    const own = cachedOwnAccount(stripe, () => key);
    assert.equal(await own(), "acct_a");
    assert.equal(await own(), "acct_a");
    assert.equal(asked.length, 1);
    key = "sk_live_2";
    assert.equal(await own(), "acct_b");
    assert.equal(asked.length, 2);
  });

  test("a failed read is not kept", async () => {
    const { stripe, asked } = fakeStripe([new Error("unreachable"), "acct_a"]);
    const own = cachedOwnAccount(stripe, () => "sk_test_1");
    await assert.rejects(own());
    assert.equal(await own(), "acct_a");
    assert.equal(asked.length, 2);
  });
});
