import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import { getRentalRemaining } from "@louez/utils";

import { openTransferCents, recordedPaymentStatus } from "@/lib/invoicing/open-transfer";

import { getOpenCharges, getOpenTotal, getRentalPaid } from "./util.payment-status";

/**
 * Elvis (elvis.16, Befund Anleitung 24.12.2026): after a bank transfer was recorded the counter's
 * money list read "Offen CHF 0.00" while the payments panel read "Offen CHF 117.00". Both now
 * write `getOpenTotal`. These cases build the figure as each place builds it.
 */
const reservation = { totalAmount: "117.00" };
const row = (over: Record<string, unknown>) => ({
  id: "p",
  type: "rental",
  method: "cash",
  status: "completed",
  amount: "117.00",
  currency: "CHF",
  ...over,
});

/** The counter's figures as reservation-detail-client builds them. */
const counter = (payments: ReturnType<typeof row>[]) => {
  const rentalPaid = getRentalPaid(payments, "CHF");
  const rentalDue = getRentalRemaining(reservation, rentalPaid, "CHF");
  const rentalToCollect = Math.max(
    0,
    Math.round((rentalDue - openTransferCents(payments) / 100) * 100) / 100,
  );
  return { rentalToCollect, openTotal: getOpenTotal(rentalDue, payments) };
};
/** The payments panel's "Offen", as unified-payment-section builds it. */
const panel = (payments: ReturnType<typeof row>[]) =>
  getOpenTotal(getRentalRemaining(reservation, getRentalPaid(payments, "CHF"), "CHF"), payments);

describe("elvis.16: one open figure for the counter and the payments panel", () => {
  test("transfer recorded, not received: both 117, nothing collected at the counter", () => {
    const payments = [
      row({ method: "transfer", status: recordedPaymentStatus("rental", "transfer", "117") }),
    ];
    assert.equal(payments[0]!.status, "pending");
    const c = counter(payments);
    assert.equal(c.openTotal, 117);
    assert.equal(panel(payments), 117);
    assert.equal(c.rentalToCollect, 0, "a transfer is never collected a second time");
  });

  test("transfer received ('Zahlung eingegangen'): both 0", () => {
    const payments = [row({ method: "transfer", status: "completed" })];
    assert.equal(counter(payments).openTotal, 0);
    assert.equal(panel(payments), 0);
  });

  test("rental paid, extra mileage open: both 57 (elvis.7 rule kept on both sides)", () => {
    const payments = [
      row({}),
      row({ id: "m", type: "adjustment", method: "transfer", status: "pending", amount: "57.00" }),
    ];
    assert.equal(getOpenCharges(payments), 57);
    assert.equal(counter(payments).openTotal, 57);
    assert.equal(panel(payments), 57);
  });

  test("nothing paid, no transfer: both the rental, counter collects it", () => {
    const c = counter([]);
    assert.equal(c.openTotal, 117);
    assert.equal(c.rentalToCollect, 117);
    assert.equal(panel([]), 117);
  });

  test("partly paid in cash, rest by transfer: both 0 once received, 40 while expected", () => {
    const cash = row({ amount: "77.00" });
    const expected = row({ id: "t", method: "transfer", status: "pending", amount: "40.00" });
    assert.equal(counter([cash, expected]).openTotal, 40);
    assert.equal(panel([cash, expected]), 40);
    assert.equal(counter([cash, expected]).rentalToCollect, 0);
    assert.equal(panel([cash, { ...expected, status: "completed" }]), 0);
  });

  test("both places read the shared rule (no second formula)", () => {
    const dir = new URL("../../app/(dashboard)/dashboard/reservations/[id]/", import.meta.url);
    const panelSrc = readFileSync(new URL("unified-payment-section.tsx", dir), "utf8");
    const clientSrc = readFileSync(new URL("reservation-detail-client.tsx", dir), "utf8");
    const counterSrc = readFileSync(new URL("reservation-counter-panel.tsx", dir), "utf8");
    assert.match(panelSrc, /totalRow\(t\("counter\.money\.due"\), openTotal,/);
    assert.match(clientSrc, /openTotal: getOpenTotal\(rentalDue, payments\)/);
    assert.match(counterSrc, /value=\{money\(openTotal\)\}/);
  });
});
