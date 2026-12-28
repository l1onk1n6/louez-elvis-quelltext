import assert from "node:assert/strict";
import { test } from "node:test";
import deEmails from "@/messages/emails/de.json";
import enEmails from "@/messages/emails/en.json";

// German is the operating language of this installation, and getEmailMessages
// (lib/email/i18n.ts) spreads the English catalogue underneath every locale. A key
// missing here therefore does not break the mail - it silently ships an English
// sentence to a German customer. This test is the guard against that.
//
// Deliberately limited to German: the French catalogue is 16 keys behind upstream
// and is not used by this installation, so widening the check would add known red.
const flatten = (value: object, prefix = ""): Record<string, string> =>
  Object.fromEntries(
    Object.entries(value).flatMap(([key, child]: [string, unknown]) => {
      const name = prefix ? `${prefix}.${key}` : key;
      if (typeof child === "string") return [[name, child]];
      assert.ok(child !== null && typeof child === "object", name);
      return Object.entries(flatten(child, name));
    }),
  );

test("the German email catalogue covers every key of the English source", () => {
  const english = flatten(enEmails);
  const german = flatten(deEmails);
  // Positive control: the catalogues are actually loaded and non-trivial.
  assert.ok(Object.keys(english).length > 200);
  assert.ok(german["confirmReservation.subject"]?.includes("Buchung"));
  const missing = Object.keys(english)
    .filter((key) => german[key] === undefined)
    .sort();
  assert.deepEqual(missing, []);
});
