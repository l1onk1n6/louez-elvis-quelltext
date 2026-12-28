import assert from "node:assert/strict";
import { test } from "node:test";

import { buildPajLoginRequest } from "./login-request";

const credentials = { email: "flotte@example.com", password: "Geheim&Passwort=1" };

test("PAJ-Anmeldung: Zugangsdaten stehen nicht in der Adresse", () => {
  const { url } = buildPajLoginRequest("https://connect.paj-gps.de/", credentials);
  assert.equal(url.href, "https://connect.paj-gps.de/api/v1/login");
  assert.equal(url.search, "");
  assert.equal(url.href.includes("flotte"), false);
  assert.equal(url.href.includes("Geheim"), false);
});

test("PAJ-Anmeldung: POST mit JSON-Rumpf { email, password }", () => {
  const { init } = buildPajLoginRequest("https://connect.paj-gps.de/", credentials);
  assert.equal(init.method, "POST");
  assert.deepEqual(init.headers, { "Content-Type": "application/json" });
  assert.deepEqual(JSON.parse(String(init.body)), credentials);
});
