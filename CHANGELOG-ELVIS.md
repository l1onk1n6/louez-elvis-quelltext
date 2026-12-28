# Changelog — Louez für Elvis Vermietung (CHANGELOG-ELVIS.md)

Alle Änderungen gegenüber [synapsr/louez](https://github.com/synapsr/louez), die auf
Elvis' Buchungsanlage (`buchung.elvis-vermietung.ch`) laufen.

Format nach [Keep a Changelog](https://keepachangelog.com/de/1.1.0/).
Versionierung: siehe [VERSIONIERUNG.md](VERSIONIERUNG.md) — `v<Louez-Basis>-elvis.<N>`.

Das `CHANGELOG.md` daneben gehört zu synapsr/louez und bleibt unverändert, damit
Übernahmen von dort ohne Konflikt gehen. Unsere Änderungen stehen nur hier.

## [Unveröffentlicht]

### Hinzugefügt
- Fusszeile der Buchungsseiten und des Kundenkontos (volle und kompakte Fassung): fester Link
  «Quelltext (AGPL-3.0)» neben AGB, Impressum und Datenschutz, auf das öffentliche
  Quelltext-Repository `https://github.com/l1onk1n6/louez-elvis-quelltext` (neuer Tab), § 13
  AGPL-3.0. Text in allen 13 Sprachen (`storefront.footer.sourceCode`).

Neue Basis: Louez **v3.0.0** (vorher v2.3.1). Unsere Funktionen werden gruppenweise auf v3
nachgespielt (Zweig `v3/umstellung`); Abnahme gegen `FUNKTIONSINVENTAR.md`.

### Geändert
- Rahmen: Upstream-Workflows (ci, docker, voice, gleap-support) stillgelegt unter
  `.github/workflows-upstream/`; Schriften (Liberation Sans) im App-Abbild für den
  QR-Zahlteil; `.dockerignore` ohne Sicherungs- und Patchdateien.
- Datenbank: eigene Wanderungen byte-gleich als 0131–0157 hinter v3 (auf Live bereits
  verbucht, laufen nicht noch einmal), 0134a nur für frische Datenbanken, 0158 vereinigt die
  Enum-Werte beider Stände; upstream 0087/0091/0124–0126 angepasst (birth_date, quote_resent).
- Land & Marke: CHF/CH als Vorgabe überall, wo v3 ohne Ladeneinstellung auf EUR/FR fällt;
  Deutsch als Standardsprache mit Englisch als Rückfall unter jeder Sprache; Sprachkataloge
  je Schlüssel zusammengeführt. Louez-Logo ersetzt: Seitenleiste, Anmeldung, Willkommensfenster,
  Kacheln u. a. tragen die Elvis-Marke, Konto-Mails (Anmeldecode, Passwort) das
  pixmatic-Zeichen; Manifest und Favicons Elvis; keine Bewertungsbitte für Louez.

### Hinzugefügt (Rückgabe durch Kunde per Link)
- Datenbank-Wanderung **0161_reservation_return_links** (neue Tabelle, nichts Bestehendes
  angefasst; Rückweg `DROP TABLE reservation_return_links`).
- Buchungsseite einer laufenden Miete: Karte «Rückgabe durch Kunde» mit «Rückgabe-Link senden»,
  «Link kopieren», «Neuen Link erzeugen» und «Link zurückziehen» (Recht `write`, nicht bei einer
  Selbstmiete). Der Link gilt einmal, bis 7 Tage nach Mietende; gespeichert wird nur der
  SHA-256 des Tokens (dazu eine verschlüsselte Kopie für «kopieren»). Ein neuer Link entwertet
  den alten. Mail `reservation_return_link` (schlicht wie «Ihre Selbstmiete»), Verlauf und
  `email_logs`.
- Kundenseite `/<laden>/rueckgabe/<token>` ohne Anmeldung: dasselbe Formular wie die Rückgabe
  der Selbstmiete (Rückgabeort mit Standort, Kilometer- bzw. Betriebsstundenstand gegen
  Abholprotokoll und letzte Rückgabe, Pflichtfotos, Schäden, Unterschrift), je Position ein
  Abschnitt. Das Formular steht jetzt einmal in `components/storefront/customer-return-form.tsx`
  und wird von beiden genutzt.
- Abschluss wie im Laden: Rückgabeprotokoll als `inspections`/`inspection_items`/
  `inspection_photos` (Fotos im Bildspeicher unter `<laden>/inspections/`), unterschrieben,
  Mehrkilometer und Verspätung nach dem Zeitpunkt des Abschickens (dieselbe Rechnung wie
  `completeInspection`, jetzt in `lib/reservations/return-charges.ts`), Zusatzrechnung wie
  bisher; Statuswechsel auf «abgeschlossen» über `changeReservationStatus` (Akteur `customer`).
  Überall markiert «Rückgabe durch Kunde per Link» (`source: customer_return_link`). Kunde
  bekommt eine Bestätigung mit dem Rückgabeprotokoll, Elvis eine Mail und die Meldung «Miete
  abgeschlossen» nach seinen Benachrichtigungs-Einstellungen. Kaution bleibt Elvis' Schritt.
- «Was ist neu»: Eintrag dazu.

### Behoben
- Server-Aktionen nahmen wieder nur 1 MB an (Next-Vorgabe): die Angabe
  `serverActions.bodySizeLimit: "24mb"` aus v2 fehlte seit dem Wechsel auf v3, dazu begrenzt
  der Proxy auf 10 MB. Betroffen waren die Fotos der Selbstmiete (Abholung und Rückgabe),
  die als Data-URL in der Aktion reisen. Jetzt 24 MB für beides (`next.config.ts`).

## [v2.3.1-elvis.9] — 2026-12-21

Keine Datenbank-Wanderung.

### Behoben
- QR-Zahlteil der Rechnungs-PDF: alle Texte (Empfangsschein, Zahlteil, Konto, Betrag,
  Adressen) erschienen als Kästchen, nur der QR-Code war lesbar. Ursache: das App-Abbild
  (Alpine) enthielt keine einzige Schrift, und `sharp`/librsvg rastert den Zahlteil mit den
  Schriften des Betriebssystems. Betroffen seit dem Zahlteil (17.12.). Jetzt installiert die
  App-Stufe `fontconfig` und `ttf-liberation` (Liberation Sans, von der SIX-Vorgabe als
  Ersatz für Helvetica/Arial zugelassen, laufweitengleich); der Bau bricht ab, wenn
  `fc-match Helvetica` nicht Liberation Sans ergibt. Der Zahlteil fordert weiter
  «Helvetica» an (`ZAHLTEIL_SCHRIFT`, mit Test).
  Dasselbe behebt Text in SVG-Logos, die für PDFs nach PNG gewandelt werden.
  Bereits ausgestellte Rechnungen bleiben wie sie sind: das PDF wird beim Ausstellen in
  `documents.file_url` gespeichert und unverändert ausgeliefert und verschickt.
  «Was ist neu»: Eintrag dazu.

## [v2.3.1-elvis.8] — 2026-12-20

Keine Datenbank-Wanderung.

### Behoben
- Kopieren in die Zwischenablage auf iPhone/iPad (Safari): «Link kopieren» bei
  «Selbstmiete» tat nichts, ohne Meldung — in der Liste, weil erst auf den Server gewartet
  und danach kopiert wurde (Safari verliert dabei die Nutzergeste), im Formular ohne
  Fehlerbehandlung. Neuer gemeinsamer Helfer `apps/web/lib/util.clipboard.ts`: kopiert
  synchron in der Geste, Text vom Server über `ClipboardItem` mit offenem Versprechen,
  Rückfall `writeText` und `execCommand("copy")`, Ergebnis immer `true`/`false`. Eingesetzt
  an allen 20 Kopierstellen (Verwaltung und Buchungsseiten), jede mit sichtbarer
  Rückmeldung bei Erfolg und Fehlschlag (Fehlschlag zeigt den Text bzw. markiert das Feld).
  Texte `common.clipboard.*` de/en/fr.
### Hinzugefügt
- «Selbstmiete»: Linkfeld schreibgeschützt, markiert sich beim Antippen; «Kopiert ✓» am
  Knopf; neuer Knopf «Teilen» (Teilen-Menü des Geräts, nur wo vorhanden). In der Liste
  bleibt ein geholter Link mit Kopieren/Teilen sichtbar, ein zweiter Klick holt nichts
  neu, Doppelklick gesperrt. «Kundenlink erstellen» ist nach dem Erstellen gesperrt, bis
  Kunde, Fahrzeug, Zeitraum oder Preis geändert werden (vorher entstand je Klick ein
  weiterer Link für dieselbe Miete). «Was ist neu»: Eintrag dazu.

## [v2.3.1-elvis.7] — 2026-12-20

Keine Datenbank-Wanderung.

### Hinzugefügt
- Fusszeile der Buchungsseiten und des Kundenkontos (auch Anmeldung per E-Mail-Code unter
  `/account`): Link «Datenschutzerklärung» neben AGB und Impressum, auf die
  Datenschutzerklärung der Hauptseite (`https://elvis-vermietung.ch/datenschutzerklaerung/`,
  neuer Tab). Texte de/en/fr; übrige Sprachen fallen auf Englisch zurück. «Was ist neu»:
  Eintrag dazu.

## [v2.3.1-elvis.6] — 2026-12-20

Keine Datenbank-Wanderung.

### Behoben
- iPhone: Nach einem Seitenwechsel in der Verwaltung (gemeldet bei «Selbstmiete») fehlte
  die Leiste oben, wenn die vorige Seite gescrollt war. Ursache: Die äussere Hülle war
  `min-h-screen` (100vh); auf dem iPhone ist das höher als der sichtbare Bereich, das
  Dokument liess sich um diese Differenz scrollen, und Next schob es beim Seitenwechsel
  per `scrollIntoView` mit. Jetzt `min-h-svh`. «Was ist neu»: Eintrag dazu.

## [v2.3.1-elvis.5] — 2026-12-19

Keine Datenbank-Wanderung.

### Behoben
- Handy-Ansicht: Top-Tabellen der Statistik und Produkttabelle einer Buchung waren
  noch 20–35 px zu breit. Name schmaler bzw. umbrechend, Zaehl- und Mengenspalte enger
  (vorher am Live-Stand durch eingespritzte Stile nachgemessen: passt dann genau).

### Geändert
- Buchungsseiten und Kundenkonto: Kopf mit dem Menü der Website (Fahrzeuge, Preise, Über
  uns, Kontakt, «Jetzt buchen»; Handy hinter Menüknopf), Logo führt zur Website, Kontomenü
  mit «Abmelden» wieder sichtbar, Gäste sehen «Mein Konto». Nur wenn die Website-Adresse
  hinterlegt ist; Kasse ohne Menü. «Was ist neu»: Eintrag dazu.

## [v2.3.1-elvis.4] — 2026-12-19

Keine Datenbank-Wanderung.

### Behoben
- «Was ist neu»: Einträge zeigten ihr Datum einen Tag zu früh (19.12. als 18.12.),
  und die Dezember-Einträge standen unter «November 2026». Ursache: Das Datum wurde im
  Browser als Mitternacht Ortszeit gebaut, next-intl formatierte aber in der Zeitzone des
  Servers (UTC). Eintrag und Monatsabschnitt rechnen jetzt mit 12:00 UTC und zeigen in
  jeder Zeitzone von UTC−11 bis UTC+11 denselben Kalendertag.

### Geändert
- «Was ist neu»: Was pixmatic für Elvis gebaut hat, trägt ein Abzeichen «pixmatic»
  (pixmatic-Gelb als Tönung, dunkle Schrift; im Dunkelmodus gelbe Schrift) und auf der
  Liste einen schmalen gelben Akzent links; neuer Filter-Reiter «pixmatic». Der
  Untertitel der Seite erklärt die Kennzeichnung (de, en, fr). Louez-Einträge bleiben
  unverändert.
- «Eigenständige Anmietung» heisst jetzt **Selbstmiete** (Menü, Schnellzugriffe, Kopf der
  Verwaltungs- und der Kundenseite, Kundenkonto, Mail an den Kunden, Herkunft neuer
  Buchungen). Bestehende Buchungen behalten ihren gespeicherten Herkunftstext.
- Zahlungsfilter der Reservierungsliste ohne «Karte» und «Scheck» (kein Terminal, keine
  Schecks). Die Werte bleiben in der Datenbank und in der Adresse gültig.
- Handy-Ansicht (unter `md`): Rechnungen, Kunden, Produkte, Angebote und die Buchungsliste
  eines Kunden als Kartenliste statt abgeschnittener Tabelle. In den Top-Tabellen der
  Statistik fällt «#», in der Produkttabelle einer Buchung «Stückpreis» unter `sm` weg.
- «Was ist neu»: Einträge zu Handy-Listen und Selbstmiete.

## [v2.3.1-elvis.3] — 2026-12-19

Erster Bau über GitHub Actions. Keine Datenbank-Wanderung.

### Hinzugefügt
- Automatische Prüfung bei jedem Push auf `main` und jedem Pull Request
  (`.github/workflows/elvis-pruefung.yml`): Typprüfung wie lokal und alle Tests.
  Ein ausgenommener Testfall steht mit Grund im Workflow.
- Reservierungsliste: Filter «Zahlung: Unbezahlt (auch teilweise)», als `payment=unpaid`
  in der Adresse (als Lesezeichen speicherbar). Erfasst nur bestätigte, laufende und
  abgeschlossene Buchungen; bezahlt ist nur, was als Mietzahlung mit Status
  «abgeschlossen» gebucht ist (abzüglich Erstattungen) — abgebrochene, fehlgeschlagene,
  hängende oder erstattete Zahlungsversuche zählen nicht. Kaution zählt nicht; Anfragen,
  Angebote, stornierte und abgelehnte Buchungen nie. Das Zahlungsabzeichen der Liste
  rechnet gleich. Der Zahlungsart-Filter kennt jetzt auch TWINT.
- Reservierungsliste: abgeschlossene Buchungen mit offener Miete (dieselbe Regel wie der
  Filter «unbezahlt») sind in Tabelle und Karten hellrot unterlegt, mit Abzeichen bzw.
  Bildschirmleser-Text «Unbezahlt». Laufende und bestätigte Buchungen bleiben ungefärbt.
- Neuigkeiten im Tool: Die vorhandene Seite «Was ist neu» (mit Ungelesen-Markierung) führt
  jetzt auch unsere Änderungen auf Deutsch — Herkunft im Abzeichen, Bestätigungen erneut
  senden, Sicherheitskorrekturen, Löschung alter Protokollfotos, Filter «unbezahlt»,
  Download-Knopf, TWINT-Bezeichnung. Ablauf zur Pflege in VERSIONIERUNG.md.
- Rechnungsliste: in der PDF-Spalte ein Knopf «Herunterladen» mit Symbol statt des
  Textes «PDF», für Bildschirmleser mit der Belegnummer beschriftet.

### Behoben
- TWINT stand in der Statistik (Zahlungsmethoden), im Kundenkonto (Zahlungsverlauf),
  im Vertrags-PDF und im Rechnungs-PDF als roher Schlüssel bzw. kleingeschrieben
  «twint»; jetzt überall «TWINT».

### Geändert
- Die 30 seit dem Übergabestand bestehenden Typfehler in `apps/web` behoben, ohne
  Änderung am Laufzeitverhalten und ohne Datenbank-Wanderung.
- Tests mit veralteter Erwartung an das Verhalten dieser Anlage angepasst
  (Rückfallsprache Deutsch, Pflichtfelder bei Neukunden, Abrechnung nach Ortszeit
  über die Sommerzeit, Bestand der unübersetzten Katalogschlüssel).
- Abbilder werden nicht mehr auf dem eigenen Server gebaut, sondern per GitHub Actions
  (`.github/workflows/elvis-abbild.yml`) und privat in `ghcr.io/l1onk1n6/elvis-louez`
  abgelegt. Die drei Workflows von synapsr/louez sind nach `.github/workflows-upstream/`
  verschoben und damit stillgelegt.
- Versionierung, Changelog und GitHub-Releases eingeführt.

## [v2.3.1-elvis.2] — 2026-12-18

Live seit 18.12.2026, 20:52. Quelle `3625451e0`. Keine Datenbank-Wanderung.

### Sicherheit
- **T-1** GPS (PAJ): Zugangsdaten bei der Anmeldung im Rumpf statt in der Adresse
  (`lib/integrations/paj/login-request.ts`), belegt an PAJs OpenAPI.
- **T-3** Mailversand: SMTP-Zugangsdaten deterministisch vom Instanz-Store, nicht vom
  zuletzt speichernden Store.
- **T-4** CSV-Import: Fehlermeldungen nach aussen generisch, Einzelheiten ins Protokoll.
- **T-5** Ungenutzte Passwort-Hilfsfunktionen für Kunden entfernt (Tabelle unverändert).
- **T-6** Eigenständige Anmietung: Store-Kürzel aus der Adresse wird an allen vier
  Aktionen gegen den Vorgang geprüft.

### Hinzugefügt
- Mail-Fenster der Buchung: «Reservierungsbestätigung erneut senden» und
  «Zahlungsbestätigung erneut senden» (an die aktuelle Kundenadresse, mit Eintrag im
  Mailprotokoll und im Verlauf).
- Aufbewahrung der Protokollfotos: täglich um 04:50 werden Fotos gelöscht, die älter als
  730 Tage sind (Objekt, Vorschaubild, Zeile; höchstens 500 je Lauf).

### Geändert
- Herkunft: Buchungen mit der Partnerkennung `webseite` (Elvis' eigene Webseite) werden
  als Herkunft `website` gespeichert statt als `api`.

## [v2.3.1-elvis.1] — 2026-12-18

Live seit 18.12.2026, 18:41. Quelle `75d83dadc`. Wanderung `0108_reservation_origin`.

### Hinzugefügt
- Herkunft einer Reservierung in eigenen Spalten `reservations.origin` (`website`,
  `team`, `api`) und `origin_detail`; Abzeichen in Liste und Karten, z. B.
  «Team – Benutzername». Altbuchungen ohne Herkunft zeigen unverändert die alte Anzeige.
- Partner der Buchungs-API können sich mit dem Kopf `x-catalog-key-id` benennen
  (`MARKETPLACE_PARTNER_KEYS`); ohne den Kopf gilt unverändert
  `MARKETPLACE_CATALOG_SECRET`, eine unbekannte Kennung wird abgewiesen.

## Vor der Versionierung (29.11.–18.12.2026)

Ausgeliefert, aber ohne Versionsnummer. Die Abbilder hiessen nach dem Inhalt
(`louez-elvis:<thema>-<datum>`); welcher Commit genau in welchem Abbild steckte, ist nur
für die zwei Auslieferungen oben belegt — darum hier ohne Tags, nach Datum.

### 2026-12-17
- Angebote mit 24-Stunden-Frist, eigener Reiter, Zustand «abgelaufen»; Wanderung 0107
  (Altangebote erhalten die Frist nachträglich). Kalender und Planung zeigen keine Angebote.
- Schweizer QR-Zahlteil auf der Rechnung, nur bei offenen Forderungen.
- Menürechte: Rechnungen freigebbar, Sperre bei Rechnungen und Analysen nachgezogen.
- Oberfläche und Mails: Englisch als Rückfall unter jede andere Sprache.

### 2026-12-16
- Vertrags-PDF: voller AGB-Anhang, Signatur-IP, online akzeptierte Buchung nicht mehr als
  «Unterschrift ausstehend». Rechnungsart aus dem Anlass statt aus der Reihenfolge.
  Deutsche Mailtexte vervollständigt.

### 2026-12-15
- Planungsansicht für das Telefon.

### 2026-12-14
- Prüfbogen protokolliert den Handelnden. Storno einer offenen Rechnung mit Gutschrift.
  Unbegrenzte Kilometer heben eine offene Nachbelastung auf.
- Sicherheitsupdate: better-auth und Next.js auf korrigierte Fassungen.

### 2026-12-10 bis 12
- Führerausweis spätestens bei der Abholung Pflicht; Kaution bei der Abholung abwählbar,
  wenn Elvis selbst gebucht hat; Rückgabe-Kilometerstand nie unter dem Abholstand;
  Einrichtungsseite und Menüeintrag der Rechnungsstellung.

### 2026-11-29/30
- Ausgangsstand der Übergabe; Menürechte serverseitig; Kundenzahlungen getrennt von
  Anbieter-Abos, TWINT für die Miete.

[Unveröffentlicht]: https://github.com/l1onk1n6/elvis-louez/compare/v2.3.1-elvis.3...main
[v2.3.1-elvis.3]: https://github.com/l1onk1n6/elvis-louez/compare/v2.3.1-elvis.2...v2.3.1-elvis.3
[v2.3.1-elvis.2]: https://github.com/l1onk1n6/elvis-louez/compare/v2.3.1-elvis.1...v2.3.1-elvis.2
[v2.3.1-elvis.1]: https://github.com/l1onk1n6/elvis-louez/releases/tag/v2.3.1-elvis.1
