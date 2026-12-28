import assert from "node:assert/strict";
import { test } from "node:test";

import { isPublicShopPathClosed } from "./util.public-shop-policy";

test("the shop's own pages are closed", () => {
  for (const path of [
    "/",
    "/catalog",
    "/catalog/anhaenger",
    "/product/abc",
    "/rental",
    "/rental-request",
    "/about",
    "/contact",
    "/embed",
    "/checkout",
    "/checkout/payment",
  ]) {
    assert.equal(isPublicShopPathClosed(path), true, `${path} should be closed`);
  }
});

test("a trailing slash closes the same page", () => {
  assert.equal(isPublicShopPathClosed("/catalog/"), true);
  assert.equal(isPublicShopPathClosed("/checkout/"), true);
});

test("the customer's own pages stay open", () => {
  for (const path of [
    "/account",
    "/account/login",
    "/account/profile",
    "/account/reservations",
    "/account/reservations/abc",
    "/account/self-service",
    "/account/success",
    "/pay/abc",
    "/authorize-deposit/abc",
    "/confirmation/abc",
    "/r/abc",
    "/rental-intake/tok",
    "/eigenstaendige-anmietung/tok",
    "/stammkundenmiete/tok",
    "/rueckgabe/tok",
    "/legal",
    "/terms",
    "/review",
  ]) {
    assert.equal(isPublicShopPathClosed(path), false, `${path} must stay open`);
  }
});

test("the payment return targets stay open although /checkout is closed", () => {
  for (const path of ["/checkout/return", "/checkout/success", "/checkout/cancelled"]) {
    assert.equal(isPublicShopPathClosed(path), false, `${path} must stay open`);
  }
});

test("the API and the files the website needs stay open", () => {
  for (const path of [
    "/api/booking/v1/availability",
    "/api/booking/v1/quote",
    "/api/booking/v1/holds",
    "/api/booking/v1/checkout",
    "/api/booking/v1/license-uploads",
    "/api/catalog/v1/products",
    "/api/webhooks/stripe",
    "/files/store/categories/x.jpeg",
  ]) {
    assert.equal(isPublicShopPathClosed(path), false, `${path} must stay open`);
  }
});

test("an unlisted page stays open, so a new page is never closed by accident", () => {
  assert.equal(isPublicShopPathClosed("/something-new"), false);
  assert.equal(isPublicShopPathClosed("/catalogue"), false);
  assert.equal(isPublicShopPathClosed("/checkout-guide"), false);
});
