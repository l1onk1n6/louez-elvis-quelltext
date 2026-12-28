import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";

import de from "@/messages/de.json";
import en from "@/messages/en.json";
import fr from "@/messages/fr.json";
import { SOURCE_CODE_URL, SourceCodeLink } from "./source-code-link";

const render = (locale: string, messages: Record<string, unknown>) =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} timeZone="Europe/Zurich" messages={messages}>
      <SourceCodeLink />
    </NextIntlClientProvider>,
  );

test("der Quelltext-Link zeigt auf das oeffentliche Quelltext-Repository", () => {
  assert.equal(SOURCE_CODE_URL, "https://github.com/l1onk1n6/louez-elvis-quelltext");
  const html = render("de", de);
  assert.match(html, /href="https:\/\/github\.com\/l1onk1n6\/louez-elvis-quelltext"/);
  assert.match(html, /target="_blank"/);
  assert.match(html, /rel="noopener noreferrer"/);
});

test("der Quelltext-Link nennt die Lizenz in jeder Betriebssprache", () => {
  assert.match(render("de", de), />Quelltext \(AGPL-3\.0\)</);
  assert.match(render("en", en), />Source code \(AGPL-3\.0\)</);
  assert.match(render("fr", fr), />Code source \(AGPL-3\.0\)</);
});
