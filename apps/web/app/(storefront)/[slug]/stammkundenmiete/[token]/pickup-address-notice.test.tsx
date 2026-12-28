import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { PickupAddressNotice } from "./pickup-address-notice";

test("Kundenseite mit Abholort: sichtbar, aber kein Eingabefeld und kein Knopf", () => {
  const html = renderToStaticMarkup(<PickupAddressNotice address="Industriestrasse 5, 8604 Volketswil" />);
  assert.match(html, /Abholort/);
  assert.match(html, /Industriestrasse 5, 8604 Volketswil/);
  assert.doesNotMatch(html, /<input|<textarea|<button|contenteditable/i);
});

test("Kundenseite ohne Abholort: nichts dazu", () => {
  assert.equal(renderToStaticMarkup(<PickupAddressNotice address={null} />), "");
  assert.equal(renderToStaticMarkup(<PickupAddressNotice address="   " />), "");
  assert.equal(renderToStaticMarkup(<PickupAddressNotice />), "");
});
