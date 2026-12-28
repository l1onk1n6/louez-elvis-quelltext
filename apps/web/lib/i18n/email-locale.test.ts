import assert from "node:assert/strict";
import { test } from "node:test";
import { getEmailLocaleFromHeaders } from "@louez/email/locale";

test("auth emails follow an explicit supported cookie", () => {
  assert.equal(
    getEmailLocaleFromHeaders(
      new Headers({ cookie: "session=opaque; NEXT_LOCALE=ko", "accept-language": "fr" }),
    ),
    "ko",
  );
});

test("auth emails resolve all new browser languages and weights", () => {
  for (const [tag, locale] of [
    ["zh-CN", "zh"],
    ["ja-JP", "ja"],
    ["ru-RU", "ru"],
    ["id-ID", "id"],
    ["ko-KR", "ko"],
  ]) {
    assert.equal(
      getEmailLocaleFromHeaders(new Headers({ "accept-language": `${tag},en;q=0.5` })),
      locale,
    );
  }
  assert.equal(
    getEmailLocaleFromHeaders(new Headers({ "accept-language": "fr;q=0,ru;q=0.8,en;q=0.5" })),
    "ru",
  );
});

test("invalid cookies and unsupported preferences cannot select a catalog", () => {
  // Der Rueckfall ist 'de', nicht 'fr' wie beim Hersteller: er steht fest in
  // packages/email/src/locale.ts und ist dort begruendet (Stefan, 01.12.2026 --
  // die Anlage steht im St. Galler Rheintal, und der Rueckfall greift bei jeder
  // Mail, die das System selbst ausloest). Er haengt NICHT an `defaultLocale`
  // aus apps/web/i18n/config.ts.
  //
  // Worum es diesem Fall eigentlich geht, bleibt unberuehrt: ein Cookie mit
  // '../../secret' darf keinen Katalog waehlen.
  assert.equal(
    getEmailLocaleFromHeaders(
      new Headers({ cookie: "NEXT_LOCALE=../../secret", "accept-language": "ar" }),
    ),
    "de",
  );
});
