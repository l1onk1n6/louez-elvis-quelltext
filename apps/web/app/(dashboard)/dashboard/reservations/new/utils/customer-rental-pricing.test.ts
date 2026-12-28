import assert from "node:assert/strict";
import { test } from "node:test";

import {
  applyCustomerRentalPricing,
  customerGroupDiscountPercent,
  customerPeriodPriceFor,
  toCustomerRentalPricing,
} from "@louez/api/services/catalogue-line-pricing";

// Elvis (0082): Kundenpreise wie auf elvis.9 -- eigener Preis je Periode vor
// Gruppenrabatt, Rabatt auf den Zeilenpreis auf den Rappen gerundet.
const line = {
  productId: "p1",
  quantity: 1,
  duration: 10,
  pricingKind: "duration" as const,
  subtotal: 567,
  originalSubtotal: 690,
  savings: 123,
  unitPrice: 567,
  promotion: null,
};

test("without customer pricing the line stays as priced", () => {
  assert.deepEqual(applyCustomerRentalPricing(line, undefined), line);
  assert.deepEqual(applyCustomerRentalPricing(line, { groupDiscountPercent: 0 }), line);
});

test("the group discount applies to the line, rounded to the cent", () => {
  const priced = applyCustomerRentalPricing(line, { groupDiscountPercent: 95 });
  assert.equal(priced.subtotal, 28.35);
  assert.equal(priced.customerPricing?.source, "group");
  assert.equal(priced.customerPricing?.discountPercent, 95);
});

test("the customer's own price per period wins over the group discount, 0 included", () => {
  const own = applyCustomerRentalPricing(line, {
    groupDiscountPercent: 95,
    productPriceOverrides: { p1: "50" },
  });
  assert.equal(own.subtotal, 500);
  assert.equal(own.customerPricing?.source, "individual");
  assert.equal(own.customerPricing?.originalUnitPrice, 567);
  const free = applyCustomerRentalPricing(line, { productPriceOverrides: { p1: "0" } });
  assert.equal(free.subtotal, 0);
});

test("a fixed-price line counts one period for the customer's price", () => {
  const fixed = applyCustomerRentalPricing(
    { ...line, pricingKind: "fixed" as const, duration: 1, quantity: 2 },
    { productPriceOverrides: { p1: "12.5" } },
  );
  assert.equal(fixed.subtotal, 25);
});

test("blank or invalid prices and discounts are ignored; rows read as stored", () => {
  assert.equal(customerPeriodPriceFor({ productPriceOverrides: { p1: "" } }, "p1"), null);
  assert.equal(customerPeriodPriceFor({ productPriceOverrides: { p1: "-3" } }, "p1"), null);
  assert.equal(customerGroupDiscountPercent({ groupDiscountPercent: 150 }), 100);
  assert.deepEqual(
    toCustomerRentalPricing({ groupDiscountPercent: "10.00", productPriceOverrides: null }),
    { groupDiscountPercent: 10, productPriceOverrides: {} },
  );
  assert.equal(toCustomerRentalPricing(null), undefined);
});
