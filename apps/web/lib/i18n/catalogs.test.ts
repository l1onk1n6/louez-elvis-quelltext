import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { test } from "node:test";
import { parse, type MessageFormatElement } from "@formatjs/icu-messageformat-parser";
import { createTranslator } from "next-intl";
import type { ReactNode } from "react";
import { bookingQuoteInputSchema, reservationLocaleSchema } from "@louez/validations";
import { locales } from "@/i18n/config";
import { DEMO_SCENES } from "@/lib/landing-demos/policy";
import {
  getEmailMessages,
  getEmailTranslator,
  resolveReservationEmailLocale,
  type EmailLocale,
} from "@/lib/email/i18n";

const addedLocales = ["zh", "ja", "ru", "id", "ko"] as const;

// Welche Gruppe fuer welche Sprache ueberhaupt eine Datei hat -- am 17.12.2026
// am Verzeichnis gemessen, nicht angenommen. Der Fall "catalog files on disk"
// weiter unten haelt diese Tabelle gegen die Platte, damit eine geloeschte oder
// neu dazugekommene Katalogdatei nicht unbemerkt an allen Faellen vorbeilaeuft.
const GROUP_LOCALES: Record<string, readonly string[]> = {
  "": locales,
  "emails/": locales,
  "supplemental/": ["en", ...addedLocales],
  "inspections/": ["de", "fr", "en", ...addedLocales],
  "invoices/": ["de", "fr", "en", ...addedLocales],
  "landing-demos/": locales,
};

// Bestandsaufnahme der noch nicht uebersetzten eigenen Ergaenzungen. Siehe den
// Hinweis in der Datei selbst; die Faelle "untranslated inventory" unten halten
// sie ehrlich.
const untranslated = JSON.parse(
  readFileSync(new URL("./unuebersetzt.json", import.meta.url), "utf8"),
) as Record<"app" | "emails/", { fr: string[]; uebrige: string[] }> & { _hinweis: string };

// Deutsch ist die Betriebssprache dieser Anlage, Englisch die Quelle -- beide
// muessen vollstaendig sein, alle anderen duerfen nur die aufgelisteten Luecken
// haben.
const COMPLETE_LOCALES = ["de", "en"] as const;
const allowedGap = (group: string, locale: string): Set<string> => {
  if ((COMPLETE_LOCALES as readonly string[]).includes(locale)) return new Set();
  const entry = group === "" ? untranslated.app : group === "emails/" ? untranslated["emails/"] : null;
  if (!entry) return new Set();
  return new Set(locale === "fr" ? entry.fr : entry.uebrige);
};

const readCatalog = (group: string, locale: string): Record<string, unknown> =>
  JSON.parse(
    readFileSync(new URL(`../../messages/${group}${locale}.json`, import.meta.url), "utf8"),
  );
const flatten = (value: object, prefix = ""): Record<string, string> =>
  Object.fromEntries(
    Object.entries(value).flatMap(([key, child]: [string, unknown]) => {
      const name = prefix ? `${prefix}.${key}` : key;
      if (typeof child === "string") return [[name, child]];
      assert.ok(child !== null && typeof child === "object", name);
      return Object.entries(flatten(child, name));
    }),
  );

// Absichtlich leere Werte: ein leerer Text ist entweder eine Entscheidung oder
// eine Luecke, und der Unterschied steht nirgends im Code. Darum hier benannt,
// mit den Sprachen, in denen der Wert leer sein DARF. Der Fall
// "deliberately blank keys" unten prueft beide Richtungen: gelistet und leer,
// nicht gelistet und gefuellt.
const DELIBERATELY_BLANK: Record<string, Record<string, readonly string[]>> = {
  // Die Werbeflaeche der Anmeldeseite (Bewertung, Kundenstimmen) ist in allen
  // dreizehn Sprachen geleert worden; die Schluessel blieben stehen, weil
  // login-social-proof.tsx sie weiterhin rendert.
  "": Object.fromEntries(
    [
      "auth.socialProofRating",
      "auth.socialProofTrusted",
      "auth.review1Quote",
      "auth.review1Role",
      "auth.review2Quote",
      "auth.review2Role",
      "auth.review3Quote",
      "auth.review3Role",
    ].map((key) => [key, locales]),
  ),
  // Nur Deutsch: die Pruefbogen dieser Anlage gehen an die Kunden des Betriebs
  // und tragen bewusst keinen Hinweis auf den Hersteller. In den anderen
  // Sprachen steht "Powered by Louez.io" weiterhin drin.
  "inspections/": { "footer.poweredBy": ["de"] },
};
const mayBeBlank = (group: string, locale: string, key: string): boolean =>
  (DELIBERATELY_BLANK[group]?.[key] ?? []).includes(locale);

// Argumentnamen einer ICU-Nachricht. Eine Uebersetzung darf ein Argument
// WEGLASSEN (deutsche Werbezeile ohne {count}) und sie darf es anders
// formatieren -- Englisch "{count} left", Italienisch
// "{count, plural, ...}" ist dieselbe Stelle, nur pluralisiert. Sie darf aber
// kein Argument HINZUFUEGEN, das die Aufrufstelle nicht liefert.
const argumentNames = (nodes: MessageFormatElement[]): string[] => {
  const names = new Set<string>();
  const walk = (elements: MessageFormatElement[]) => {
    for (const element of elements) {
      // 0 ist Literaltext, 7 das `#` einer Pluralform, 8 eine Auszeichnung --
      // alles andere traegt einen Argumentnamen.
      if (element.type !== 0 && element.type !== 7 && element.type !== 8)
        names.add(String(element.value));
      if (element.type === 5 || element.type === 6)
        Object.values(element.options).forEach((option) => walk(option.value));
      if (element.type === 8) walk(element.children);
    }
  };
  walk(nodes);
  return [...names].sort();
};

const tagNames = (nodes: MessageFormatElement[]): string[] => {
  const names = new Set<string>();
  const walk = (elements: MessageFormatElement[]) => {
    for (const element of elements) {
      if (element.type === 8) {
        names.add(String(element.value));
        walk(element.children);
      }
      if (element.type === 5 || element.type === 6)
        Object.values(element.options).forEach((option) => walk(option.value));
    }
  };
  walk(nodes);
  return [...names].sort();
};

const signature = (nodes: MessageFormatElement[]): string[] => {
  const tokens = new Set<string>();
  const walk = (elements: MessageFormatElement[]) => {
    for (const element of elements) {
      if (element.type !== 0 && element.type !== 7) tokens.add(`${element.type}:${element.value}`);
      if (element.type === 5 || element.type === 6)
        Object.values(element.options).forEach((option) => walk(option.value));
      if (element.type === 8) walk(element.children);
    }
  };
  walk(nodes);
  return [...tokens].sort();
};

test("catalog files on disk match the group table", () => {
  const root = new URL("../../messages/", import.meta.url);
  for (const [group, expected] of Object.entries(GROUP_LOCALES)) {
    const present = locales.filter((locale) =>
      existsSync(new URL(`${group}${locale}.json`, root)),
    );
    assert.deepEqual([...present].sort(), [...expected].sort(), `messages/${group || "."}`);
  }
});

for (const [group, groupLocales] of Object.entries(GROUP_LOCALES)) {
  for (const locale of groupLocales) {
    test(`${locale} ${group || "app"}: catalog keys and ICU arguments match the English source`, () => {
      const source = flatten(readCatalog(group, "en"));
      const translated = flatten(readCatalog(group, locale));
      const gap = allowedGap(group, locale);
      // Fehlend: nur was in unuebersetzt.json steht. Ueberzaehlig: gar nichts --
      // ein Schluessel ohne englische Quelle ist in allen anderen zwoelf
      // Sprachen unuebersetzbar und faellt dort als roher Pfad in die Ansicht.
      assert.deepEqual(
        Object.keys(source).filter((key) => !(key in translated) && !gap.has(key)),
        [],
        `${locale}/${group}: fehlt und steht nicht in unuebersetzt.json`,
      );
      assert.deepEqual(
        Object.keys(translated).filter((key) => !(key in source)),
        [],
        `${locale}/${group}: Schluessel ohne englische Quelle`,
      );
      for (const [key, value] of Object.entries(source)) {
        if (!(key in translated)) continue;
        if (mayBeBlank(group, locale, key)) continue;
        assert.ok(translated[key].trim(), `${locale}/${group}${key} is empty`);
        let original: MessageFormatElement[];
        try {
          original = parse(value);
        } catch {
          // The SEO verification placeholder is literal HTML, not an ICU message.
          assert.equal(key, "dashboard.settings.seoSettings.verification.placeholder");
          assert.equal(translated[key], value);
          continue;
        }
        const actual = parse(translated[key]);
        const sourceArguments = argumentNames(original);
        assert.deepEqual(
          argumentNames(actual).filter((name) => !sourceArguments.includes(name)),
          [],
          `${locale}/${group}${key}: Argument, das die englische Quelle nicht kennt`,
        );
        const sourceTags = tagNames(original);
        assert.deepEqual(
          tagNames(actual).filter((name) => !sourceTags.includes(name)),
          [],
          `${locale}/${group}${key}: Auszeichnung, die die englische Quelle nicht kennt`,
        );
        // Ein gerades Hochkomma ist in ICU das Fluchtzeichen: "'{name}' aanmaken"
        // macht aus dem Platzhalter stillen Literaltext, der Kunde liest dann
        // "{name}". Darum: steht der Name im Rohtext, muss er auch geparst da sein.
        for (const name of sourceArguments) {
          if (!translated[key].includes(`{${name}`)) continue;
          assert.ok(
            argumentNames(actual).includes(name),
            `${locale}/${group}${key}: {${name}} steht im Text, ist aber kein Platzhalter (ICU-Flucht?)`,
          );
        }
        const values: Record<string, number | ((chunks: ReactNode) => ReactNode)> = {};
        for (const token of signature(actual)) {
          const [type, name] = token.split(":");
          values[name] = type === "8" ? (chunks) => chunks : 2;
        }
        const t = createTranslator({
          locale,
          messages: { message: translated[key] },
          onError: (error) => {
            throw error;
          },
        });
        assert.ok(t.rich("message", values) !== undefined, `${locale}/${group}${key}`);
      }
    });
  }
}

for (const locale of addedLocales) {
  test(`${locale}: booking validation and reservation email locale accept the chosen language`, () => {
    assert.equal(reservationLocaleSchema.parse(locale), locale);
    assert.equal(
      bookingQuoteInputSchema.parse({
        storeId: "s".repeat(21),
        startAt: "2026-10-01T09:00:00Z",
        endAt: "2026-10-02T09:00:00Z",
        locale,
        items: [{ productId: "p".repeat(21), quantity: 1 }],
      }).locale,
      locale,
    );
    assert.equal(resolveReservationEmailLocale(locale, "FR"), locale);
    assert.ok(getEmailTranslator(locale)("common.greeting", { name: "QA" }));
  });
}

// Beide Richtungen der Leer-Liste. Ohne die zweite Richtung waere sie ein
// Freibrief: ein Schluessel bliebe darin stehen, nachdem der Text
// zurueckgekommen ist.
test("deliberately blank keys are blank exactly where they are listed", () => {
  for (const group of Object.keys(GROUP_LOCALES)) {
    for (const locale of GROUP_LOCALES[group]) {
      const catalog = flatten(readCatalog(group, locale));
      for (const [key, value] of Object.entries(catalog)) {
        if (mayBeBlank(group, locale, key)) {
          assert.equal(value.trim(), "", `${locale}/${group}${key}: gelistet, aber gefuellt`);
        } else {
          assert.ok(value.trim(), `${locale}/${group}${key}: leer und nicht gelistet`);
        }
      }
    }
  }
});

test("unsupported booking languages are rejected", () => {
  assert.equal(reservationLocaleSchema.safeParse("xx").success, false);
});

// Die Luecken-Liste darf keine echte Luecke verstecken. Zwei Zaehne: jeder
// Eintrag muss in Deutsch UND Englisch vorhanden sein (sonst fehlt er dort, wo
// es weh tut), und er muss in mindestens einer Sprache wirklich fehlen (sonst
// ist er uebersetzt worden und gehoert aus der Liste heraus).
for (const [name, group] of [
  ["app", ""],
  ["emails/", "emails/"],
] as const) {
  test(`untranslated inventory for ${name} stays measured`, () => {
    const entry = group === "" ? untranslated.app : untranslated["emails/"];
    const listed = [...new Set([...entry.fr, ...entry.uebrige])];
    assert.ok(listed.length > 0);
    const present = Object.fromEntries(
      GROUP_LOCALES[group].map((locale) => [locale, flatten(readCatalog(group, locale))]),
    );
    for (const locale of COMPLETE_LOCALES) {
      assert.deepEqual(
        listed.filter((key) => !(key in present[locale])),
        [],
        `${locale}/${group}: in unuebersetzt.json gelistet, fehlt aber in der Betriebssprache`,
      );
    }
    assert.deepEqual(
      listed.filter((key) => GROUP_LOCALES[group].every((locale) => key in present[locale])),
      [],
      `${group}: uebersetzt, gehoert aus unuebersetzt.json heraus`,
    );
  });
}

// Englisch ist der Rueckfall jeder Mailsprache. Der Fall haengt an
// getEmailMessages, nicht an den Katalogdateien: ein flaches Spread ersetzte
// einen nur teilweise uebersetzten Teilbaum komplett, sodass die darin
// fehlenden Schluessel als roher Pfad `emails.newRequestLandlord.payment` im
// Mailtext landeten. Gemessen am 17.12.2026: 5 Schluessel, 11 von 13 Sprachen.
test("every email key resolves in every language, English as the fallback", () => {
  const source = flatten(readCatalog("emails/", "en"));
  for (const locale of locales) {
    const resolved = flatten(getEmailMessages(locale as EmailLocale).emails);
    const missing = Object.keys(source).filter((key) => !(key in resolved));
    assert.deepEqual(missing, [], `${locale}: kein Rueckfall fuer ${missing.length} Schluessel`);
    const t = getEmailTranslator(locale as EmailLocale);
    for (const key of [
      "newRequestLandlord.payment",
      "newRequestLandlord.depositCash",
      "depositOutcome.releasedTitle",
      "common.greeting",
    ]) {
      const text = t(key as never, { name: "QA" } as never) as string;
      assert.ok(text.trim(), `${locale}/${key} ist leer`);
      assert.ok(
        !text.startsWith("emails."),
        `${locale}/${key} liefert den rohen Pfad statt eines Textes: ${text}`,
      );
    }
  }
});

test("Russian duration plurals cover singular, paucal, plural and fractions", () => {
  const t = createTranslator({
    locale: "ru",
    messages: { days: flatten(readCatalog("", "ru"))["common.days"] },
  });
  for (const [count, expected] of [
    [1, "1 день"],
    [2, "2 дня"],
    [5, "5 дней"],
    [21, "21 день"],
    [22, "22 дня"],
  ] as const) {
    assert.equal(t("days", { count }), expected);
  }
});

test("the marketing poster generator covers the same languages", () => {
  const script = readFileSync(
    new URL("../../scripts/landing-demo-posters.mjs", import.meta.url),
    "utf8",
  );
  const list = script.match(/const locales = (\[[\s\S]*?\]);/);
  assert.ok(list);
  assert.deepEqual(JSON.parse(list[1]), locales);
});

test("every demo scene and contract page ships an asset for every supported locale", () => {
  const root = new URL("../../public/", import.meta.url);
  const posters = JSON.parse(readFileSync(new URL("demo-posters/manifest.json", root), "utf8"));
  const documents = JSON.parse(readFileSync(new URL("demo-documents/manifest.json", root), "utf8"));
  for (const locale of locales) {
    for (const scene of DEMO_SCENES.filter((value) => value !== "rental")) {
      const key = `${scene}.${locale}`;
      const size = statSync(new URL(`demo-posters/${key}.webp`, root)).size;
      assert.ok(size > 0, key);
      assert.equal(posters.bytes[key], size, `${key}: stale poster manifest`);
    }
    const pages = documents.contract[locale];
    assert.ok(Number.isInteger(pages) && pages > 0, `${locale}: contract pages`);
    for (let page = 1; page <= pages; page++) {
      assert.ok(
        statSync(new URL(`demo-documents/contract.${locale}.p${page}.webp`, root)).size > 0,
      );
    }
  }
});

test("translated contract links preserve the storefront terms route", () => {
  // Deutsch nennt bewusst die ECHTE Adresse statt des Platzhalters:
  // "Allgemeine Geschaeftsbedingungen: elvis-vermietung.ch/agb". Fuer diese
  // Anlage ist das richtig -- der Platzhalter {slug}.{domain}/terms wuerde auf
  // eine Adresse zeigen, die es hier nicht gibt, waehrend /agb lebt (am
  // 16.12.2026 geprueft: HTTP 200, 70 KB, AGB-Text drin).
  //
  // Der Test wird deshalb nicht entschaerft, sondern praezisiert: entweder der
  // Platzhalter ODER eine konkrete Adresse. Ein leerer oder linkloser Text
  // faellt weiterhin durch -- und genau das ist der Zweck dieses Falls.
  const KONKRET = /[a-z0-9-]+\.[a-z]{2,}\/[a-z0-9-]+/i;
  for (const locale of locales) {
    const copy = flatten(readCatalog("", locale));
    const wert = copy["contract.conditions.termsLink"];
    assert.ok(
      wert.includes("{slug}.{domain}/terms") || KONKRET.test(wert),
      `${locale}: weder Platzhalter noch konkrete Adresse in ${JSON.stringify(wert)}`,
    );
  }
});
