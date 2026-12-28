import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/*
 * security.ts laedt "server-only" und die Auth-Umgebung und laesst sich darum
 * im Test nicht importieren. Geprueft wird deshalb die Quelle selbst.
 *
 * Kunden melden sich ausschliesslich ueber Einmalcodes und Zugangslinks an.
 * Eine Passwortanmeldung fuer Kunden gibt es nicht; die zwei Hilfsfunktionen
 * dafuer hatten keinen einzigen Aufrufer und sind entfernt. Kommen sie zurueck,
 * soll das eine bewusste Entscheidung sein, nicht ein Ueberbleibsel.
 */
const source = readFileSync(new URL("./security.ts", import.meta.url), "utf8");

test("Kundenzugang: keine Passwort-Hilfsfunktionen in security.ts", () => {
  assert.doesNotMatch(source, /hashCustomerPassword/);
  assert.doesNotMatch(source, /verifyCustomerPassword/);
  assert.doesNotMatch(source, /scryptSync/);
});

test("Kundenzugang: Token- und Dokumentfunktionen bleiben", () => {
  for (const name of [
    "createCustomerIntakeToken",
    "hashCustomerIntakeToken",
    "encryptCustomerDocument",
    "decryptCustomerDocument",
  ]) {
    assert.match(source, new RegExp(`export const ${name}\\b`));
  }
});
