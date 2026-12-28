# Versionierung

## Schema

```
v<Louez-Basis>-elvis.<N>
```

- **Louez-Basis** — die Version von [synapsr/louez](https://github.com/synapsr/louez),
  auf der dieser Stand aufsetzt. Heute `3.0.0` (Zweig `v3/umstellung`, ab Tag `v3.0.0`).
  Bis zur Umschaltung lief Live auf `2.3.1` (`v2.3.1-elvis.1` … `v2.3.1-elvis.9`).
- **N** — fortlaufende Nummer unserer Auslieferungen auf dieser Basis, beginnend bei 1.
  Wird die Basis angehoben (z. B. auf Louez 3.1.0), beginnt N wieder bei 1:
  `v3.1.0-elvis.1`. Erste Version auf v3: `v3.0.0-elvis.1`.

Jede Version ist ein Git-Tag auf genau dem Commit, aus dem das ausgelieferte Abbild
gebaut wurde, und hat einen Abschnitt im [CHANGELOG-ELVIS](CHANGELOG-ELVIS.md) sowie ein
GitHub-Release.

## Ablauf einer Auslieferung

1. Änderungen auf `main`, jede mit Test. Einträge in CHANGELOG-ELVIS.md unter
   «Unveröffentlicht» sammeln.
   **Zu jeder Version auch «Was ist neu» im Tool pflegen** (Seite
   `/dashboard/whats-new`, mit Ungelesen-Markierung pro Benutzer):
   - je **Thema** ein Eintrag oben in `apps/web/lib/whats-new.constants.ts`
     (`id: "elvis-<thema>"`, `category` feature / improvement / fix, `date` = Tag der
     Auslieferung, `href` auf die betroffene Seite, wo sinnvoll; neueste zuerst),
   - Titel und Kurztext unter `dashboard.whatsNew.announcements.<id>` in
     `apps/web/messages/de.json`, `en.json`, `fr.json` (nur per Textbearbeitung, nicht
     neu serialisieren), die übrigen Sprachen in `apps/web/lib/i18n/unuebersetzt.json`,
   - Langtext `apps/web/content/whats-new/<id>/de.md` (2–5 Sätze) und `en.md`
     (Rückfall aller übrigen Sprachen),
   - geschrieben für Elvis als Anwender: was er sieht und was es ihm bringt — keine
     Commit-Nummern, keine Fachbegriffe. Sicherheitskorrekturen allgemein formulieren.
   `lib/whats-new.constants.test.ts` prüft Reihenfolge, Texte und Langtexte.
2. Den Abschnitt «Unveröffentlicht» in `[v3.0.0-elvis.N] — JJJJ-MM-TT` umbenennen,
   verbuchen, Tag `v3.0.0-elvis.N` setzen und hochladen.
3. Der Tag startet `.github/workflows/elvis-abbild.yml`: Bau auf GitHub, Abbild nach
   `ghcr.io/l1onk1n6/elvis-louez/web:v3.0.0-elvis.N`, Release mit dem
   Changelog-Abschnitt als Text.
4. Elvis' Server holt das Abbild (`docker pull`), Wanderung falls nötig, dann
   Umschaltung in `/opt/louez/docker-compose.yml` und die Prüfungen vorher/nachher
   (Buchungs-API, Schema, Protokoll).
5. Im Release vermerken, wann die Version live ging.

Ein Abbild, das nicht ausgeliefert wird (Probebau), bekommt keinen Versions-Tag.
