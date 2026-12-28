import assert from "node:assert/strict";
import { test } from "node:test";

import {
  daysSinceIssue,
  isOpenTransferRental,
  openTransferCents,
  recordedPaymentStatus,
  transferReminderDue,
} from "./open-transfer";

test("Überweisung der Miete bleibt offen, alles andere wird sofort verbucht", () => {
  assert.equal(recordedPaymentStatus("rental", "transfer", "120.00"), "pending");
  for (const method of ["cash", "card", "check", "other"]) {
    assert.equal(recordedPaymentStatus("rental", method, "120.00"), "completed", method);
  }
  for (const type of ["deposit", "damage", "adjustment", "deposit_return"]) {
    assert.equal(recordedPaymentStatus(type, "transfer", "50.00"), "completed", type);
  }
  // Eine negative Anpassung oder 0 ist keine Forderung.
  assert.equal(recordedPaymentStatus("rental", "transfer", "0.00"), "completed");
});

test("offene Überweisungen einer Buchung werden erkannt und summiert", () => {
  const rows = [
    { type: "rental", method: "transfer", status: "pending", amount: "100.10" },
    { type: "rental", method: "transfer", status: "completed", amount: "30.00" },
    { type: "rental", method: "cash", status: "pending", amount: "5.00" },
    { type: "deposit", method: "transfer", status: "pending", amount: "500.00" },
    { type: "rental", method: "transfer", status: "pending", amount: "19.90" },
  ];
  assert.equal(rows.filter(isOpenTransferRental).length, 2);
  assert.equal(openTransferCents(rows), 12000);
});

test("Tage seit Rechnungsdatum und Hinweis ab 10 Tagen", () => {
  assert.equal(daysSinceIssue("2026-12-12", "2026-12-22"), 10);
  assert.equal(daysSinceIssue("2026-12-13", "2026-12-22"), 9);
  assert.equal(daysSinceIssue("2026-11-30", "2026-12-01"), 1);
  assert.equal(daysSinceIssue("2026-12-23", "2026-12-22"), 0);
  assert.equal(daysSinceIssue("kaputt", "2026-12-22"), 0);
  assert.equal(transferReminderDue(9), false);
  assert.equal(transferReminderDue(10), true);
});
