import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { isValidElement, type ReactNode } from "react";
import * as nodeModule from "node:module";
import de from "@/messages/de.json";

const fixtureDirectory = mkdtempSync(join(tmpdir(), "louez-ip-probe-"));
const fixturePath = join(fixtureDirectory, "env.cjs");
writeFileSync(fixturePath, "exports.env = { NEXT_PUBLIC_APP_URL: 'https://example.invalid' };");
after(() => rmSync(fixtureDirectory, { recursive: true }));
const registerHooks = Reflect.get(nodeModule, "registerHooks");
if (typeof registerHooks !== "function")
  throw new Error("This test requires Node.js registerHooks");
registerHooks({
  resolve(
    specifier: string,
    context: { parentURL?: string },
    nextResolve: (
      specifier: string,
      context: { parentURL?: string },
    ) => { url: string; shortCircuit?: boolean },
  ) {
    if (specifier === "@/env" || specifier.endsWith("/apps/web/env.ts"))
      return { shortCircuit: true, url: pathToFileURL(fixturePath).href };
    return specifier === "server-only"
      ? { shortCircuit: true, url: "node:module" }
      : nextResolve(specifier, context);
  },
});

const textOf = (node: ReactNode): string => {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(" ");
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return "";
};

const date = new Date("2026-09-08T09:00:00Z");

const renderText = async (extra: Record<string, unknown> = {}) => {
  const { ContractDocument } = await import("./contract");
  const { reservation: reservationExtra, ...documentExtra } = extra;
  return textOf(
    ContractDocument({
      store: { slug: "test", name: "Test location" },
      reservation: {
        number: "TEST",
        startDate: date,
        endDate: date,
        createdAt: date,
        signedAt: date,
        subtotalAmount: "20",
        totalAmount: "20",
        depositAmount: "0",
        customer: { firstName: "Test", lastName: "Client", email: "test@example.invalid" },
        items: [],
        payments: [],
        ...(reservationExtra as Record<string, unknown> | undefined),
      },
      document: { number: "TEST", generatedAt: date },
      translations: de.contract,
      locale: "de",
      timezone: "Europe/Zurich",
      ...documentExtra,
    }),
  );
};

test("the recorded signature IP is printed with its label", async () => {
  const text = await renderText({ reservation: { signatureIp: "203.0.113.42" } });
  assert.ok(text.includes(de.contract.signature.ipLabel), "ipLabel fehlt");
  assert.ok(text.includes("203.0.113.42"), "IP fehlt");
});

test("no IP row without a recorded IP", async () => {
  const text = await renderText();
  assert.ok(!text.includes(de.contract.signature.ipLabel), "ipLabel faelschlich gedruckt");
});

test("every protocol string resolves, none renders as undefined", async () => {
  const text = await renderText({
    isReturnCopy: true,
    termsAcceptedAt: date,
    selfServiceProtocol: {
      pickupOperatingHours: "120.5",
      returnOperatingHours: "133.0",
      pickupOdometerKm: null,
      returnOdometerKm: null,
      returnSignatureImage: null,
      damageDescription: "Kratzer links",
      returnDamageDescription: "Delle hinten",
      pickupPhotos: [],
      returnPhotos: [],
    },
  });

  assert.ok(!text.includes("undefined"), "ein Textbaustein fehlt (undefined im PDF)");
  assert.ok(text.includes(de.contract.protocol.returnDocumentType), "returnDocumentType fehlt");
  assert.ok(text.includes(de.contract.protocol.title), "title fehlt");
  assert.ok(text.includes("Betriebsstundenstand bei Übergabe: 120.5 h"), "operatingHoursPickup fehlt");
  assert.ok(text.includes("Betriebsstundenstand bei Rückgabe: 133 h"), "operatingHoursReturn fehlt");
  assert.ok(text.includes("Festgestellte Schäden: Kratzer links"), "damageFound fehlt");
  assert.ok(
    text.includes("Festgestellte Schäden bei Rückgabe: Delle hinten"),
    "damageFoundReturn fehlt",
  );
  assert.ok(text.includes("gelesen und akzeptiert"), "termsAcceptedAt fehlt");
  assert.ok(!text.includes("{date}"), "Platzhalter {date} nicht ersetzt");
  assert.ok(!text.includes("{value}"), "Platzhalter {value} nicht ersetzt");
  assert.ok(!text.includes("{text}"), "Platzhalter {text} nicht ersetzt");
});

test("the odometer variant resolves too", async () => {
  const text = await renderText({
    selfServiceProtocol: {
      pickupOperatingHours: null,
      returnOperatingHours: null,
      pickupOdometerKm: 48210,
      returnOdometerKm: 48655,
      returnSignatureImage: null,
      damageDescription: null,
      returnDamageDescription: null,
      pickupPhotos: [{ caption: "Heck", dataUrl: "data:image/png;base64,AA" }],
      returnPhotos: [],
    },
  });

  assert.ok(!text.includes("undefined"), "ein Textbaustein fehlt (undefined im PDF)");
  assert.ok(text.includes("Kilometerstand bei Übergabe: 48210 km"), "odometerPickup fehlt");
  assert.ok(text.includes("Kilometerstand bei Rückgabe: 48655 km"), "odometerReturn fehlt");
  assert.ok(text.includes(de.contract.protocol.pickupColumn), "pickupColumn fehlt");
  assert.ok(text.includes(de.contract.protocol.notCaptured), "notCaptured fehlt");
  assert.ok(text.includes(de.contract.protocol.notCapturedYet), "notCapturedYet fehlt");
  assert.ok(!text.includes("{value}"), "Platzhalter {value} nicht ersetzt");
});
