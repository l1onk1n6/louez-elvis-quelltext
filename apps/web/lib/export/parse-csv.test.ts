import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CSV_IMPORT_FAILED_MESSAGE,
  CsvFormatError,
  parseCsv,
  publicCsvImportError,
} from "./parse-csv";

test("CSV-Import: ein Datenbankfehler geht nicht roh an den Aufrufer", () => {
  const dbError = new Error(
    "Duplicate entry 'kunde@example.com' for key 'customers.customers_store_email_unique'",
  );
  assert.equal(publicCsvImportError(dbError), CSV_IMPORT_FAILED_MESSAGE);
});

test("CSV-Import: auch Nicht-Error-Werte ergeben die generische Meldung", () => {
  assert.equal(publicCsvImportError("SELECT * FROM customers"), CSV_IMPORT_FAILED_MESSAGE);
  assert.equal(publicCsvImportError(undefined), CSV_IMPORT_FAILED_MESSAGE);
});

test("CSV-Import: Formfehler der Datei bleiben fuer den Aufrufer lesbar", () => {
  assert.throws(() => parseCsv('a,b\n"offen,2'), CsvFormatError);
  try {
    parseCsv("nur,kopf\n");
    assert.fail("parseCsv haette werfen muessen");
  } catch (error) {
    assert.ok(error instanceof CsvFormatError);
    assert.equal(publicCsvImportError(error), "CSV must contain a header and at least one data row");
  }
});

test("CSV-Import: doppelte Spalten melden den Formfehler", () => {
  try {
    parseCsv("Email,Email\na@b.ch,c@d.ch\n");
    assert.fail("parseCsv haette werfen muessen");
  } catch (error) {
    assert.equal(publicCsvImportError(error), "CSV contains duplicate column names");
  }
});
