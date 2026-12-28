import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";

import de from "@/messages/de.json";
import en from "@/messages/en.json";
import fr from "@/messages/fr.json";
import { PRIVACY_POLICY_URL, PrivacyPolicyLink } from "./privacy-policy-link";

const render = (locale: string, messages: Record<string, unknown>) =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} timeZone="Europe/Zurich" messages={messages}>
      <PrivacyPolicyLink />
    </NextIntlClientProvider>,
  );

test("der Datenschutz-Link zeigt auf die Datenschutzerklaerung der Hauptseite", () => {
  assert.equal(PRIVACY_POLICY_URL, "https://elvis-vermietung.ch/datenschutzerklaerung/");
  const html = render("de", de);
  assert.match(html, /href="https:\/\/elvis-vermietung\.ch\/datenschutzerklaerung\/"/);
  assert.match(html, /target="_blank"/);
  assert.match(html, /rel="noopener noreferrer"/);
});

test("der Datenschutz-Link ist auf Deutsch, Englisch und Franzoesisch beschriftet", () => {
  assert.match(render("de", de), />Datenschutzerklärung</);
  assert.match(render("en", en), />Privacy policy</);
  assert.match(render("fr", fr), />Politique de confidentialité</);
});
