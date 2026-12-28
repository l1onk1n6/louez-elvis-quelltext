import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { WHATS_NEW_ANNOUNCEMENTS, parseWhatsNewDate } from "@/lib/whats-new.constants";

import {
  countWhatsNewByFilter,
  groupWhatsNewByMonth,
  matchesWhatsNewFilter,
} from "./util.whats-new-page";

// Die Seite "Was ist neu" zeigte "2026-12-19" als 18.12.2026 und legte die
// Dezember-Eintraege unter "November 2026": der Browser baute Mitternacht
// Ortszeit, next-intl formatierte in UTC (die Zone des Servers). Hier wird
// jede Kombination aus Zone des Erzeugers (process.env.TZ) und Zone des
// Formatierers von UTC-11 bis UTC+11 durchgespielt.
const ZONES = [
  "Pacific/Pago_Pago", // UTC-11
  "America/Los_Angeles",
  "UTC",
  "Europe/Zurich",
  "Asia/Tokyo",
  "Pacific/Noumea", // UTC+11
];

const originalTz = process.env.TZ;
afterEach(() => {
  if (originalTz === undefined) delete process.env.TZ;
  else process.env.TZ = originalTz;
});

const day = (date: Date, timeZone: string) =>
  new Intl.DateTimeFormat("de-CH", { dateStyle: "medium", timeZone }).format(date);
const month = (date: Date, timeZone: string) =>
  new Intl.DateTimeFormat("de-CH", { month: "long", year: "numeric", timeZone }).format(date);

const entry = (id: string, date: string) => ({
  ...WHATS_NEW_ANNOUNCEMENTS[0],
  id,
  date,
});

test("an entry date is the same calendar day in every zone", () => {
  for (const creator of ZONES) {
    process.env.TZ = creator;
    const date = parseWhatsNewDate("2026-12-19");
    for (const formatter of ZONES) {
      assert.equal(day(date, formatter), "19.12.2026", `${creator} -> ${formatter}`);
    }
  }
});

test("month sections keep their month at the boundary, in every zone", () => {
  for (const creator of ZONES) {
    process.env.TZ = creator;
    const groups = groupWhatsNewByMonth([
      entry("a", "2026-12-19"),
      entry("b", "2026-12-01"),
      entry("c", "2026-11-30"),
    ]);
    assert.deepEqual(
      groups.map((group) => [group.key, group.announcements.map((a) => a.id)]),
      [
        ["2026-12", ["a", "b"]],
        ["2026-11", ["c"]],
      ],
    );
    for (const formatter of ZONES) {
      assert.equal(month(groups[0].date, formatter), "Dezember 2026", `${creator} -> ${formatter}`);
      assert.equal(month(groups[1].date, formatter), "November 2026", `${creator} -> ${formatter}`);
      assert.equal(
        month(parseWhatsNewDate("2026-12-01"), formatter),
        "Dezember 2026",
        `${creator} -> ${formatter}`,
      );
      assert.equal(day(parseWhatsNewDate("2026-11-30"), formatter), "30.11.2026");
    }
  }
});

test("the pixmatic filter keeps exactly the entries pixmatic built", () => {
  const kept = WHATS_NEW_ANNOUNCEMENTS.filter((a) => matchesWhatsNewFilter(a, "pixmatic"));
  assert.ok(kept.length >= 7);
  assert.ok(kept.every((a) => a.id.startsWith("elvis-")));
  assert.equal(countWhatsNewByFilter(WHATS_NEW_ANNOUNCEMENTS).pixmatic, kept.length);
  assert.equal(
    WHATS_NEW_ANNOUNCEMENTS.filter((a) => matchesWhatsNewFilter(a, "all")).length,
    WHATS_NEW_ANNOUNCEMENTS.length,
  );
  for (const category of ["feature", "improvement", "fix"] as const) {
    assert.ok(
      WHATS_NEW_ANNOUNCEMENTS.filter((a) => matchesWhatsNewFilter(a, category)).every(
        (a) => a.category === category,
      ),
    );
  }
});
