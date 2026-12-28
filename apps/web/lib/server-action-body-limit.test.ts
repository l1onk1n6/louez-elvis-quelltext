import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/**
 * Elvis (elvis.19): Kundenformulare ohne Anmeldung (Selbstmiete, Rueckgabe per Link) schicken
 * ihre Fotos als Data-URL in der Server-Aktion -- bis 18 MB. Next nimmt ohne Angabe 1 MB an,
 * der Proxy 10 MB; v2 hatte 24 MB, in v3 fehlte die Angabe. Gelesen wird die Datei, weil
 * next.config beim Laden dotenv und next-intl anzieht.
 */
const config = readFileSync(new URL("../next.config.ts", import.meta.url), "utf8");
// customer-protocol-photos.ts ist server-only; die Grenze der Fotos wird aus dem Text gelesen.
const photos = readFileSync(new URL("./reservations/customer-protocol-photos.ts", import.meta.url), "utf8");
const MAX_CUSTOMER_PROTOCOL_PHOTO_BYTES = Number(
  /export const MAX_CUSTOMER_PROTOCOL_PHOTO_BYTES = ([\d_]+);/.exec(photos)![1]!.replaceAll("_", ""),
);

test("Server-Aktionen und Proxy nehmen die Fotos der Kundenformulare an", () => {
  const limit = /const SERVER_ACTION_BODY_LIMIT = "(\d+)mb";/.exec(config);
  assert.ok(limit, "SERVER_ACTION_BODY_LIMIT fehlt");
  assert.ok(Number(limit[1]) * 1024 * 1024 > MAX_CUSTOMER_PROTOCOL_PHOTO_BYTES * 1.2, "Grenze zu knapp");
  assert.match(config, /serverActions:\s*\{\s*bodySizeLimit:\s*SERVER_ACTION_BODY_LIMIT\s*\}/);
  assert.match(config, /proxyClientMaxBodySize:\s*SERVER_ACTION_BODY_LIMIT/);
});
