import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { mock, test } from "node:test";

import { closeNetworkForSuite } from "@/lib/testing/network-guard";

closeNetworkForSuite();

// The same-origin image route of a private bucket. An API upload waits in
// staging until Louez has checked it: the route never serves it, and never
// even asks the bucket for it.

const read: string[] = [];
mock.module("@/lib/storage/files", {
  namedExports: {
    isProxiedStorage: () => true,
    getStorageClient: () => ({
      send: async (command: { input: { Key: string } }) => {
        read.push(command.input.Key);
        return {
          Body: Readable.from([Buffer.from([0x89, 0x50, 0x4e, 0x47])]),
          ContentType: "image/png",
        };
      },
    }),
  },
});

// Elvis (T-6): Abnahmefotos nur fuer Mitglieder des Ladens.
let memberRole: string | null = null;
mock.module("@/lib/store-context", {
  namedExports: {
    verifyStoreAccess: async () => memberRole,
    hasPermission: (role: string, permission: string) =>
      permission === "read" && ["owner", "admin", "member"].includes(role),
  },
});

const get = async (key: string) => {
  const { GET } = await import("./route");
  return GET(new Request(`https://app.louez.test/files/${key}`), {
    params: Promise.resolve({ key: key.split("/") }),
  });
};

test("an upload still in staging is never served", async () => {
  const staged = await get("uploads-staging/store_a/categories/aaaaaaaaaaaaaaaaaaaaa.png");
  assert.equal(staged.status, 404);
  assert.deepEqual(read, [], "the bucket is not asked");
});

test("a published image is served", async () => {
  const served = await get("store_a/categories/aaaaaaaaaaaaaaaaaaaaa.png");
  assert.equal(served.status, 200);
  assert.deepEqual(read, ["store_a/categories/aaaaaaaaaaaaaaaaaaaaa.png"]);
});

test("Elvis: ein Abnahmefoto ohne Anmeldung -> 404, ohne den Speicher zu fragen", async () => {
  read.length = 0;
  memberRole = null;
  const refused = await get("store_a/inspections/aaaaaaaaaaaaaaaaaaaaa.webp");
  assert.equal(refused.status, 404);
  assert.equal(refused.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(read, []);
});

test("Elvis: ein Abnahmefoto fuer ein Mitglied -> 200, nicht zwischengespeichert", async () => {
  read.length = 0;
  memberRole = "member";
  const served = await get("store_a/inspections/aaaaaaaaaaaaaaaaaaaaa.webp");
  assert.equal(served.status, 200);
  assert.match(served.headers.get("cache-control") ?? "", /private, no-store/);
  memberRole = null;
});
