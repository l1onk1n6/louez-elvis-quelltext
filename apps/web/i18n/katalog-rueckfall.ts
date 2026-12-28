/**
 * Englisch unter jede andere Sprache legen, damit eine fehlende Uebersetzung
 * lesbaren Text zeigt statt des Schluesselpfads.
 *
 * Stefans Entscheid 17.12.2026: «Rueckfall von anderen Sprachen ausser Deutsch
 * ist immer Englisch.» Anlass war die Zahlungsauswahl in der Kasse, die nur auf
 * Deutsch vorlag — ein Besucher mit englischem Browser las dort
 * `storefront.checkout.payment.rentTitle` statt eines Satzes.
 *
 * Diese Datei haengt bewusst an NICHTS: kein `server-only`, kein Datenbankzugriff.
 * Nur so kann der Gegentest den echten Entscheider aufrufen statt eine Kopie —
 * `i18n/request.ts` zieht ueber den Store-Zugriff `server-only` mit und laesst
 * sich ausserhalb des Next-Laufs nicht laden.
 */

export type Katalog = { [schluessel: string]: string | Katalog };

/**
 * TIEF zusammenfuehren, nicht flach: die Kataloge sind verschachtelt, ein
 * `{...en, ...xx}` wuerde einen ganzen Zweig durch den unvollstaendigen der
 * Zielsprache ersetzen und damit mehr Luecken erzeugen als es schliesst.
 */
export function tiefZusammenfuehren(unten: Katalog, oben: Katalog): Katalog {
  const ergebnis: Katalog = { ...unten };
  for (const [schluessel, wert] of Object.entries(oben)) {
    const darunter = ergebnis[schluessel];
    ergebnis[schluessel] =
      typeof wert === "object" && wert !== null && typeof darunter === "object" && darunter !== null
        ? tiefZusammenfuehren(darunter, wert)
        : wert;
  }
  return ergebnis;
}
