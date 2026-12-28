import assert from "node:assert/strict";
import { test } from "node:test";

import { getOpenCharges } from "./util.payment-status";

// Elvis (elvis.7): what counts as an open charge on top of the rental.
test("a pending extra-mileage adjustment counts as open", () => {
  assert.equal(
    getOpenCharges([
      { type: "adjustment", status: "pending", amount: "87.50" },
      { type: "rental", status: "completed", amount: "300.00" },
    ]),
    87.5,
  );
});

test("pending damage charges add up with it, to the cent", () => {
  assert.equal(
    getOpenCharges([
      { type: "adjustment", status: "pending", amount: "0.10" },
      { type: "damage", status: "pending", amount: "0.20" },
    ]),
    0.3,
  );
});

test("paid, refunded, negative or rental rows do not count", () => {
  assert.equal(
    getOpenCharges([
      { type: "adjustment", status: "completed", amount: "87.50" },
      { type: "adjustment", status: "pending", amount: "-20.00" },
      { type: "adjustment", status: "pending", amount: "15.00", refundOfPaymentId: "x" },
      { type: "rental", status: "pending", amount: "300.00" },
      { type: "deposit", status: "pending", amount: "500.00" },
    ]),
    0,
  );
});
