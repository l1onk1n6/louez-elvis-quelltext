import assert from "node:assert/strict";
import { test } from "node:test";

import { selfServiceStartedText } from "./util.self-service-started";

test("a pickup says the rental has started, with the return time and the contract", () => {
  const text = selfServiceStartedText({
    segmentKind: "initial",
    returnBy: "Montag, 28. Dezember 2026 18:00 (Europe/Zurich)",
    hasContract: true,
  });
  assert.equal(text.subject, "Ihre Miete läuft");
  assert.match(text.message, /Ihre Miete hat begonnen/);
  assert.match(text.message, /Rückgabe bis: Montag, 28\. Dezember 2026 18:00/);
  assert.match(text.message, /Mietvertrag finden Sie im Anhang/);
  // No counter visit in a self-service rental: nothing to bring along.
  assert.doesNotMatch(text.message, /mitbringen|Führerausweis|Ausweis/);
});

test("an extension says so, and no contract line without an attachment", () => {
  const text = selfServiceStartedText({ segmentKind: "extension", returnBy: "x", hasContract: false });
  assert.equal(text.subject, "Ihre Mietverlängerung läuft");
  assert.match(text.message, /Mietverlängerung ist erfasst/);
  assert.doesNotMatch(text.message, /Anhang/);
});
