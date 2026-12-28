import assert from "node:assert/strict";
import { test } from "node:test";

import { applySavedSmtpSettings, loadInstanceSmtpSettings } from "./smtp-instance";

/** Zwei Stores mit eigenen Zugangsdaten; die Instanz liefert "store_alt" aus. */
const saved: Record<string, string> = { store_alt: "smtp-alt", store_neu: "smtp-neu" };

function fakeDeps(instanceStoreId: string | null) {
  const applied: string[] = [];
  const reads: string[] = [];
  return {
    applied,
    reads,
    deps: {
      findInstanceStoreId: async () => instanceStoreId,
      readSettings: async (storeId: string) => {
        reads.push(storeId);
        return saved[storeId] ?? null;
      },
      apply: (settings: string) => { applied.push(settings); },
    },
  };
}

test("Start: aktiv werden die Zugangsdaten des Instanz-Stores, nicht die eines anderen", async () => {
  const { deps, applied, reads } = fakeDeps("store_alt");
  assert.equal(await loadInstanceSmtpSettings(deps), "applied");
  assert.deepEqual(reads, ["store_alt"]);
  assert.deepEqual(applied, ["smtp-alt"]);
});

test("Start: ohne eingerichteten Store wird nichts gelesen und nichts aktiv", async () => {
  const { deps, applied, reads } = fakeDeps(null);
  assert.equal(await loadInstanceSmtpSettings(deps), "no-store");
  assert.deepEqual(reads, []);
  assert.deepEqual(applied, []);
});

test("Start: Instanz-Store ohne eigene Zugangsdaten nimmt keine fremden", async () => {
  const { deps, applied } = fakeDeps("store_ohne");
  assert.equal(await loadInstanceSmtpSettings(deps), "no-settings");
  assert.deepEqual(applied, []);
});

test("Speichern aus einem anderen Store ueberschreibt den Versand der Instanz nicht", async () => {
  const { deps, applied } = fakeDeps("store_alt");
  assert.equal(await applySavedSmtpSettings("store_neu", "smtp-neu", deps), false);
  assert.deepEqual(applied, []);
});

test("Speichern aus dem Instanz-Store wird sofort aktiv", async () => {
  const { deps, applied } = fakeDeps("store_alt");
  assert.equal(await applySavedSmtpSettings("store_alt", "smtp-alt-2", deps), true);
  assert.deepEqual(applied, ["smtp-alt-2"]);
});
