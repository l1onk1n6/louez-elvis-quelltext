# Louez – Fassung Elvis Vermietung

Quelltext der unter **buchung.elvis-vermietung.ch** betriebenen Fassung von
[Louez](https://github.com/Synapsr/Louez), bereitgestellt nach § 13 der
GNU Affero General Public License Version 3 (AGPL-3.0).

- **Grundlage:** Louez **v3.0.0** von Synapsr – <https://github.com/Synapsr/Louez>
  (Copyright © 2026 Synapsr und Mitwirkende). Die ursprüngliche README von Louez liegt
  unverändert in [`README.louez.md`](README.louez.md), die französische in
  [`README.fr.md`](README.fr.md).
- **Betrieb:** pixmatic betreibt diese Fassung für Elvis Vermietung.
- **Änderungen gegenüber Louez:** siehe [`CHANGELOG-ELVIS.md`](CHANGELOG-ELVIS.md) und
  [`VERSIONIERUNG.md`](VERSIONIERUNG.md).
- **Lizenz:** [`LICENSE`](LICENSE) (AGPL-3.0), Urheberhinweise: [`NOTICE`](NOTICE).
  Die Software wird ohne Gewährleistung im Sinne der AGPL-3.0 bereitgestellt.

## Versionen

Jeder Tag in diesem Repository entspricht genau einem ausgelieferten Abbild:

| Tag in diesem Repo | Ausgeliefertes Abbild       | Louez-Basis |
|--------------------|-----------------------------|-------------|
| `v3.0.0-elvis.18`  | `louez-elvis:v3.0.0-elvis.18` | v3.0.0    |
| `v3.0.0-elvis.19`  | `louez-elvis:v3.0.0-elvis.19` | v3.0.0    |
| `v3.0.0-elvis.20`  | `louez-elvis:v3.0.0-elvis.20` | v3.0.0    |
| `v3.0.0-elvis.21`  | `louez-elvis:v3.0.0-elvis.21` | v3.0.0    |
| `v3.0.0-elvis.22`  | `louez-elvis:v3.0.0-elvis.22` | v3.0.0    |

Schema: `v<Louez-Basis>-elvis.<N>` – N zählt die Auslieferungen auf einer Basis.
Jede Fassung wird hier als ein einzelner Commit abgelegt; die interne
Entwicklungshistorie ist nicht Teil dieses Repositorys.

## Platzhalter

Damit keine Personendaten und kein Markenmaterial veröffentlicht werden, sind im
Vergleich zum ausgelieferten Stand folgende Stellen ersetzt. Alle Dateien behalten
Name, Format und Abmessungen; der Code bleibt bau- und lauffähig.

- **E-Mail-Adressen** in den Datenbank-Wanderungen
  `packages/db/src/migrations/0135_team_admin_menu_permissions.sql` und
  `0139_elvis_admin_owner_roles.sql` → `admin@example.invalid` / `owner@example.invalid`.
- **Ein Kundenname** in einem Testkommentar
  (`apps/web/lib/invoicing/core.invoice-kind.test.ts`) → neutral umschrieben.
- **TWINT:** der QR-Code `apps/web/public/images/twint-elvis-balic-qr.svg` und der
  Händlerlink in `apps/web/lib/invoicing/twint-rental-payment.ts` (Rückfallwert;
  im Betrieb über `TWINT_PAYMENT_URL` setzbar) → Platzhalter.
- **Logos und Icons von Elvis Vermietung** (`apps/web/app/icon.png`, `apple-icon.png`,
  `favicon.ico`, `apps/web/public/favicon*.{png,svg}`, `apple-touch-icon.png`,
  `email/louez-icon*.png`, `icons/elvis-*.png`, `icons-louez-vorlage-20261130/*.png`)
  → neutrale graue Platzhalterbilder.

Nicht enthalten sind Betriebsdaten: keine `.env`, keine Datenbank, keine Kundendateien.

---

## English

This repository holds the **Corresponding Source** of the Louez instance running at
**buchung.elvis-vermietung.ch**, published under section 13 of the GNU AGPL v3.

- Based on **Louez v3.0.0** by Synapsr – <https://github.com/Synapsr/Louez>
  (original README unchanged in `README.louez.md`).
- Operated by pixmatic for Elvis Vermietung. Changes: `CHANGELOG-ELVIS.md` (German).
- Each tag matches exactly one deployed image (`louez-elvis:<tag>`); each version is a
  single commit without internal history.
- Personal e-mail addresses, one customer name in a test comment, the store's TWINT
  QR code / merchant link and the store's logos/icons have been replaced by neutral
  placeholders (same file names, formats and dimensions).
- License: AGPL-3.0 (`LICENSE`), notices in `NOTICE`.
