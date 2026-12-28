import assert from "node:assert/strict";
import { test } from "node:test";

import { renderToStaticMarkup } from "react-dom/server";

import { WHATS_NEW_ANNOUNCEMENTS } from "@/lib/whats-new.constants";

import { WhatsNewPublisherBadge } from "./whats-new-publisher-badge";

const pixmatic = WHATS_NEW_ANNOUNCEMENTS.filter((a) => a.publisher === "pixmatic");
const upstream = WHATS_NEW_ANNOUNCEMENTS.filter((a) => a.publisher === undefined);

test("pixmatic marks exactly Elvis' own entries", () => {
  assert.deepEqual(
    pixmatic.map((a) => a.id),
    WHATS_NEW_ANNOUNCEMENTS.filter((a) => a.id.startsWith("elvis-")).map((a) => a.id),
  );
  assert.ok(pixmatic.length >= 7);
  assert.equal(pixmatic.length + upstream.length, WHATS_NEW_ANNOUNCEMENTS.length);
  assert.ok(upstream.length > 0);
});

test("the badge renders for pixmatic entries only", () => {
  for (const announcement of pixmatic) {
    const html = renderToStaticMarkup(<WhatsNewPublisherBadge announcement={announcement} />);
    assert.match(html, /data-publisher="pixmatic"/, announcement.id);
    assert.match(html, />pixmatic<\/span>/, announcement.id);
  }
  for (const announcement of upstream) {
    assert.equal(
      renderToStaticMarkup(<WhatsNewPublisherBadge announcement={announcement} />),
      "",
      announcement.id,
    );
  }
});

// Gelb traegt im hellen Dashboard nie Schrift: dort steht die dunkle Tinte auf
// der Toenung, das Gelb nur im Dunkelmodus.
test("light mode prints ink on the tint, yellow text only in dark mode", () => {
  const html = renderToStaticMarkup(<WhatsNewPublisherBadge announcement={pixmatic[0]} />);
  assert.match(html, /text-\[#13131f\]/);
  assert.match(html, /dark:text-\[#E8D400\]/);
  assert.doesNotMatch(html, /(?<!dark:)text-\[#E8D400\]/);
});
