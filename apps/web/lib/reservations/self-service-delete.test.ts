import assert from "node:assert/strict";
import { test } from "node:test";

import { isSelfServiceJourneyDeletable } from "./self-service-delete";

const wartend = { status: "awaiting_customer", reservationId: null, termsAcceptedAt: null, pickupSignature: null };

test("Selbstmiete loeschen: wartender Vorgang darf geloescht werden", () => {
  assert.equal(isSelfServiceJourneyDeletable(wartend), true);
});

test("Selbstmiete loeschen: ab Unterschrift/Abholung gesperrt", () => {
  for (const status of ["processing", "awaiting_pickup", "active", "extension_processing", "returned", "completed", "cancelled"]) {
    assert.equal(isSelfServiceJourneyDeletable({ ...wartend, status }), false, status);
  }
  // Zwischenstaende: Status noch wartend, aber schon unterschrieben/zugestimmt/gebucht.
  assert.equal(isSelfServiceJourneyDeletable({ ...wartend, pickupSignature: "data:image/png;base64,AAAA" }), false);
  assert.equal(isSelfServiceJourneyDeletable({ ...wartend, termsAcceptedAt: new Date() }), false);
  assert.equal(isSelfServiceJourneyDeletable({ ...wartend, reservationId: "r".repeat(21) }), false);
});
