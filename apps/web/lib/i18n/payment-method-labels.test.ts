import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { payments } from "@louez/db/schema";

// Jede Stelle, die eine Zahlungsart per Schluessel nachschlaegt, zeigt bei
// fehlendem Schluessel den rohen Wert an ("paymentMethods.twint", im Vertrag
// "twint" klein). Die Werte kommen aus dem Schema selbst, nicht abgeschrieben:
// eine neue Zahlungsart in der Datenbank faellt hier auf, bevor sie roh in der
// Ansicht steht.
const METHODS = payments.method.enumValues;

const NAMESPACES: { group: string; path: string; reader: string }[] = [
  {
    group: "",
    path: "dashboard.statistics.paymentMethods",
    reader: "analytics/sales/payment-methods-breakdown.tsx",
  },
  {
    group: "",
    path: "storefront.account.paymentHistory.methods",
    reader: "components/storefront/account/reservation-payments-card.tsx",
  },
  { group: "", path: "contract.paymentMethods", reader: "lib/pdf/contract.tsx" },
  { group: "", path: "dashboard.reservations.payment.methods", reader: "reservations-filters.tsx" },
  { group: "invoices/", path: "methods", reader: "lib/pdf/invoice.tsx" },
];

const readCatalog = (group: string, locale: string): Record<string, unknown> =>
  JSON.parse(
    readFileSync(new URL(`../../messages/${group}${locale}.json`, import.meta.url), "utf8"),
  );

test("the payment method enum is read from the schema", () => {
  assert.ok(METHODS.includes("twint"));
  assert.ok(METHODS.length >= 7);
});

for (const locale of ["de", "en"] as const) {
  for (const { group, path, reader } of NAMESPACES) {
    test(`${locale} ${group}${path}: every payment method has a label (${reader})`, () => {
      const node = path
        .split(".")
        .reduce<unknown>(
          (value, key) => (value as Record<string, unknown> | undefined)?.[key],
          readCatalog(group, locale),
        ) as Record<string, unknown> | undefined;
      assert.ok(node && typeof node === "object", `${locale}/${group}${path} fehlt`);
      assert.deepEqual(
        METHODS.filter((method) => typeof node[method] !== "string" || !node[method]),
        [],
        `${locale}/${group}${path}: Zahlungsart ohne Bezeichnung`,
      );
    });
  }
}
