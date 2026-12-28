import type { Locale as DateFnsLocale } from "date-fns";
import { createTranslator } from "next-intl";

// Email message files — the `emails` subtree lives in its own small per-locale
// files so the templates (also rendered in the browser for the dashboard
// preview) don't drag the full app messages into the client bundle.
import frEmails from "@/messages/emails/fr.json";
import enEmails from "@/messages/emails/en.json";
import deEmails from "@/messages/emails/de.json";
import esEmails from "@/messages/emails/es.json";
import itEmails from "@/messages/emails/it.json";
import nlEmails from "@/messages/emails/nl.json";
import plEmails from "@/messages/emails/pl.json";
import ptEmails from "@/messages/emails/pt.json";
import zhEmails from "@/messages/emails/zh.json";
import jaEmails from "@/messages/emails/ja.json";
import ruEmails from "@/messages/emails/ru.json";
import idEmails from "@/messages/emails/id.json";
import koEmails from "@/messages/emails/ko.json";

import type { EmailLocale } from "@louez/email";
import { isLocale } from "@/lib/i18n/format-locale";
import { resolveFormatLocale } from "@/lib/i18n/format-locale";
export type { EmailLocale };

// Type for email messages structure (use the French subtree as reference)
type EmailMessages = { emails: typeof frEmails };

// Map of locale to messages
const messagesMap = {
  fr: { emails: frEmails },
  en: { emails: enEmails },
  de: { emails: deEmails },
  es: { emails: esEmails },
  it: { emails: itEmails },
  nl: { emails: nlEmails },
  pl: { emails: plEmails },
  pt: { emails: ptEmails },
  zh: { emails: zhEmails },
  ja: { emails: jaEmails },
  ru: { emails: ruEmails },
  id: { emails: idEmails },
  ko: { emails: koEmails },
};

// Date format patterns by locale
const dateFormatPatterns: Record<
  EmailLocale,
  {
    full: string;
    short: string;
    dateTime: string;
    /** The day alone, for a date shown above its time. */
    day: string;
    time: string;
  }
> = {
  zh: {
    full: "yyyy年M月d日 EEEE HH:mm",
    short: "M月d日 HH:mm",
    dateTime: "yyyy年M月d日 HH:mm",
    day: "yyyy年M月d日 EEE",
    time: "HH:mm",
  },
  ja: {
    full: "yyyy年M月d日 EEEE HH:mm",
    short: "M月d日 HH:mm",
    dateTime: "yyyy年M月d日 HH:mm",
    day: "yyyy年M月d日 (EEE)",
    time: "HH:mm",
  },
  ru: {
    full: "EEEE, d MMMM yyyy HH:mm",
    short: "d MMM HH:mm",
    dateTime: "d MMMM yyyy HH:mm",
    day: "EEE, d MMMM yyyy",
    time: "HH:mm",
  },
  id: {
    full: "EEEE, d MMMM yyyy HH.mm",
    short: "d MMM HH.mm",
    dateTime: "d MMMM yyyy HH.mm",
    day: "EEE, d MMM yyyy",
    time: "HH.mm",
  },
  ko: {
    full: "yyyy년 M월 d일 EEEE HH:mm",
    short: "M월 d일 HH:mm",
    dateTime: "yyyy년 M월 d일 HH:mm",
    day: "yyyy년 M월 d일 (EEE)",
    time: "HH:mm",
  },
  fr: {
    full: "EEEE d MMMM yyyy 'à' HH:mm",
    short: "d MMM 'à' HH:mm",
    dateTime: "d MMMM yyyy 'à' HH:mm",
    day: "EEE d MMMM yyyy",
    time: "HH:mm",
  },
  en: {
    full: "EEEE, MMMM d, yyyy 'at' h:mm a",
    short: "MMM d 'at' h:mm a",
    dateTime: "MMMM d, yyyy 'at' h:mm a",
    day: "EEE, MMM d, yyyy",
    time: "h:mm a",
  },
  de: {
    full: "EEEE, d. MMMM yyyy 'um' HH:mm",
    short: "d. MMM 'um' HH:mm",
    dateTime: "d. MMMM yyyy 'um' HH:mm",
    day: "EEE, d. MMMM yyyy",
    time: "HH:mm",
  },
  es: {
    full: "EEEE, d 'de' MMMM 'de' yyyy 'a las' HH:mm",
    short: "d MMM 'a las' HH:mm",
    dateTime: "d 'de' MMMM 'de' yyyy 'a las' HH:mm",
    day: "EEE, d 'de' MMM 'de' yyyy",
    time: "HH:mm",
  },
  it: {
    full: "EEEE d MMMM yyyy 'alle' HH:mm",
    short: "d MMM 'alle' HH:mm",
    dateTime: "d MMMM yyyy 'alle' HH:mm",
    day: "EEE d MMMM yyyy",
    time: "HH:mm",
  },
  nl: {
    full: "EEEE d MMMM yyyy 'om' HH:mm",
    short: "d MMM 'om' HH:mm",
    dateTime: "d MMMM yyyy 'om' HH:mm",
    day: "EEE d MMMM yyyy",
    time: "HH:mm",
  },
  pl: {
    full: "EEEE, d MMMM yyyy 'o' HH:mm",
    short: "d MMM 'o' HH:mm",
    dateTime: "d MMMM yyyy 'o' HH:mm",
    day: "EEE, d MMMM yyyy",
    time: "HH:mm",
  },
  pt: {
    full: "EEEE, d 'de' MMMM 'de' yyyy 'às' HH:mm",
    short: "d MMM 'às' HH:mm",
    dateTime: "d 'de' MMMM 'de' yyyy 'às' HH:mm",
    day: "EEE, d 'de' MMM 'de' yyyy",
    time: "HH:mm",
  },
};

/**
 * Map country code to email locale
 * Countries not in this map will default to English
 */
const countryToLocaleMap: Record<string, EmailLocale> = {
  // French
  FR: "fr", // France
  BE: "fr", // Belgium (French is more common for business)
  CH: "de", // Switzerland (German is the default for this self-hosted instance)
  LU: "fr", // Luxembourg
  MC: "fr", // Monaco
  // German
  DE: "de", // Germany
  AT: "de", // Austria
  LI: "de", // Liechtenstein
  // Spanish
  ES: "es", // Spain
  MX: "es", // Mexico
  AR: "es", // Argentina
  CO: "es", // Colombia
  CL: "es", // Chile
  // Italian
  IT: "it", // Italy
  SM: "it", // San Marino
  // Dutch
  NL: "nl", // Netherlands
  // Polish
  PL: "pl", // Poland
  // Portuguese
  PT: "pt", // Portugal
  BR: "pt", // Brazil
  CN: "zh",
  JP: "ja",
  RU: "ru",
  ID: "id",
  KR: "ko",
  // English (explicit)
  GB: "en", // United Kingdom
  US: "en", // United States
  CA: "en", // Canada
  AU: "en", // Australia
  NZ: "en", // New Zealand
  IE: "en", // Ireland
};

/**
 * Get email locale from country code.
 *
 * Faellt auf DEUTSCH zurueck, nicht auf Englisch: der Betrieb ist
 * deutschsprachig, und eine Altbuchung ohne Sprache und ohne Land soll ihre
 * Mail nicht auf Englisch bekommen. Der Wert steht hier absichtlich fest und
 * haengt NICHT an `defaultLocale` aus i18n/config.ts -- wer ihn aendert,
 * aendert die Sprache jeder solchen Mail.
 */
export function getLocaleFromCountry(countryCode: string | null | undefined): EmailLocale {
  if (!countryCode) return "de";
  return countryToLocaleMap[countryCode.toUpperCase()] || "de";
}

/**
 * Englisch ist der Rueckfall fuer jede Sprache -- aber ein flaches Spread
 * ERSETZT einen nur teilweise uebersetzten Teilbaum komplett, statt ihn zu
 * ergaenzen. Bis zum 17.12.2026 wurden deshalb nur `confirmReservation` und
 * `paymentConfirmation` von Hand tief gemischt; jeder andere Teilbaum verlor
 * seinen Rueckfall, sobald er ueberhaupt existierte.
 *
 * Gemessen am 17.12.2026: `newRequestLandlord` ist in 11 der 13 Sprachen
 * teilweise uebersetzt, und die darin fehlenden 5 Schluessel (payment,
 * paymentOnline, paymentCash, depositCard, depositCash) landeten als roher
 * Pfad `emails.newRequestLandlord.payment` im Mailtext statt auf Englisch.
 * `depositOutcome` dagegen fehlt ganz und bekam darum zufaellig den richtigen
 * Rueckfall -- derselbe Fehler konnte also je nach Uebersetzungsstand sichtbar
 * sein oder nicht.
 *
 * Darum rekursiv mischen: Englisch als Grundlage, die Sprache darueber, auf
 * jeder Ebene. Die Aufzaehlung einzelner Teilbaeume entfaellt.
 */
const mitRueckfall = (rueckfall: unknown, vorne: unknown): unknown => {
  const istBaum = (wert: unknown) =>
    wert !== null && typeof wert === "object" && !Array.isArray(wert);
  if (!istBaum(rueckfall) || !istBaum(vorne)) return vorne === undefined ? rueckfall : vorne;
  const ergebnis: Record<string, unknown> = { ...(rueckfall as Record<string, unknown>) };
  for (const [schluessel, wert] of Object.entries(vorne as Record<string, unknown>)) {
    ergebnis[schluessel] =
      schluessel in ergebnis ? mitRueckfall(ergebnis[schluessel], wert) : wert;
  }
  return ergebnis;
};

/**
 * Get email translations for a given locale
 */
export function getEmailMessages(locale: EmailLocale = "de"): EmailMessages {
  const messages = messagesMap[locale] || messagesMap.de;
  return {
    emails: mitRueckfall(enEmails, messages.emails) as EmailMessages["emails"],
  };
}

/**
 * Get email-specific translations
 */
export function getEmailTranslations(locale: EmailLocale = "de") {
  const messages = getEmailMessages(locale);
  return messages.emails;
}

/**
 * Get a next-intl translator for email messages, including ICU interpolation.
 */
export function getEmailTranslator(locale: EmailLocale = "de") {
  return createTranslator({
    locale,
    messages: getEmailMessages(locale),
    namespace: "emails",
  });
}

/**
 * Get date-fns locale for formatting dates
 */
export function getDateLocale(locale: EmailLocale = "de"): DateFnsLocale {
  return resolveFormatLocale(locale).dateFns;
}

/**
 * Get date format patterns for a locale
 */
export function getDateFormatPatterns(locale: EmailLocale = "de") {
  return dateFormatPatterns[locale] || dateFormatPatterns.fr;
}

/** Get a currency formatter using the email language. */
export function getCurrencyFormatter(locale: EmailLocale = "fr", currency: string = "CHF") {
  return (amount: number) =>
    new Intl.NumberFormat(resolveFormatLocale(locale).intl, {
      style: "currency",
      currency: currency,
    }).format(amount);
}

/**
 * Default locale for emails
 */
export const defaultEmailLocale: EmailLocale = "fr";

export function resolveReservationEmailLocale(
  reservationLocale: string | null | undefined,
  storeCountry: string | null | undefined,
): EmailLocale {
  return reservationLocale && isLocale(reservationLocale)
    ? reservationLocale
    : getLocaleFromCountry(storeCountry);
}
