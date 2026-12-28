import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { StorefrontProductPricing } from "@/lib/storefront/storefront.types";

import { getLineBillingNote, getRecordedBilledMinutes } from "./util.billed-duration";

const startDate = new Date("2027-01-15T13:00:00Z");
// 2 days 20 hours.
const endDate = new Date("2027-01-18T09:00:00Z");

const pumps: StorefrontProductPricing = {
  price: "70",
  basePeriodMinutes: 1440,
  enforceStrictTiers: false,
  pricingTiers: [
    { id: "week", period: 10080, price: "171.50", minDuration: null, discountPercent: null },
  ],
};

describe("getLineBillingNote", () => {
  // Elvis: ein Tagesprodukt rechnet volle Tage und die guenstigste Kombination
  // (Tagespakete, packages/utils calculate.ts): 3 Tage = 210 > Woche 171.50, also
  // die Woche. Upstream: anteilig (prorated).
  test("a daily grid bills whole days, capped by a cheaper package (Elvis)", () => {
    assert.deepEqual(getLineBillingNote({ product: pumps, startDate, endDate }), {
      detail: { mode: "rate", periodMinutes: 10080 },
      billedMinutes: 10080,
    });
  });

  test("a strict package says the package and the billed packages", () => {
    assert.deepEqual(
      getLineBillingNote({ product: { ...pumps, enforceStrictTiers: true }, startDate, endDate }),
      { detail: { mode: "package", periodMinutes: 10080, count: 1 }, billedMinutes: 10080 },
    );
  });

  test("a price per day bills the started days", () => {
    const daily: StorefrontProductPricing = { price: "35", pricingMode: "day" };
    assert.deepEqual(getLineBillingNote({ product: daily, startDate, endDate }), {
      detail: null,
      billedMinutes: 3 * 1440,
    });
    assert.equal(
      getLineBillingNote({
        product: daily,
        startDate,
        endDate: new Date("2027-01-18T13:00:00Z"),
      }),
      null,
    );
  });

  test("nothing to explain without a period or for a fixed price", () => {
    assert.equal(getLineBillingNote({ product: pumps, startDate: undefined, endDate }), null);
    assert.equal(
      getLineBillingNote({ product: { ...pumps, pricingKind: "fixed" }, startDate, endDate }),
      null,
    );
  });
});

describe("getRecordedBilledMinutes", () => {
  const recorded = (breakdown: Record<string, unknown> | null, basePeriodMinutes = null) =>
    getRecordedBilledMinutes({ breakdown, basePeriodMinutes, startDate, endDate });

  test("reads the billed periods of a per-period line", () => {
    assert.equal(recorded({ duration: 3, pricingMode: "day" }), 3 * 1440);
  });

  test("stays silent when the breakdown cannot tell", () => {
    assert.equal(recorded(null), null);
    assert.equal(recorded({ duration: 3, pricingMode: "day", isManualOverride: true }), null);
    assert.equal(recorded({ duration: 1, pricingMode: "day", pricingKind: "fixed" }), null);
    assert.equal(recorded({ duration: "3", pricingMode: "day" }), null);
    assert.equal(
      getRecordedBilledMinutes({
        breakdown: { duration: 3, pricingMode: "day" },
        basePeriodMinutes: 1440,
        startDate,
        endDate,
      }),
      null,
    );
  });
});
