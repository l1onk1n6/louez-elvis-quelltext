/**
 * Herkunft einer Reservierung -- getrennt von `source`.
 *
 * `source` nennt die anlegende FUNKTION ("manual" aus dem Dashboard, "online"
 * aus der oeffentlichen Kasse, "marketplace" aus der Buchungs-API). Das ist
 * keine Aussage darueber, woher der Kunde kam: in der Liste stand deshalb
 * "Marktplatz" fuer Buchungen, die nie ueber einen Marktplatz liefen.
 *
 * `origin` traegt die echte Herkunft, `originDetail` die Stelle dahinter.
 */

export const RESERVATION_ORIGINS = {
  /** Oeffentliche Kasse des Ladens. Detail: Verkaufskanal und Referrer. */
  website: "website",
  /** Im Dashboard von Hand angelegt. Detail: angemeldeter Benutzer. */
  team: "team",
  /** Ueber die Buchungs-API. Detail: Name des Partners. */
  api: "api",
} as const;

export type ReservationOrigin = (typeof RESERVATION_ORIGINS)[keyof typeof RESERVATION_ORIGINS];

/**
 * Was ein Schreiber ueber die Herkunft weiss. Wird durchgereicht statt in der
 * schreibenden Funktion bestimmt: dieselbe Funktion bedient teils das Personal,
 * teils den Kunden selbst.
 */
export type ReservationOriginContext = {
  origin: ReservationOrigin;
  originDetail: string | null;
};

/**
 * Partnerkennung (`x-catalog-key-id`) der eigenen Webseite des Betriebs.
 *
 * Die Buchungsstrecke auf der Webseite spricht technisch die Buchungs-API,
 * ist aber kein Partner: der Kunde hat beim Betrieb selbst gebucht. Unter
 * dieser Kennung ist die Herkunft darum `website`, nicht `api`.
 */
export const WEBSITE_PARTNER_KEY_ID = "webseite";

/**
 * Herkunft einer Reservierung aus der Buchungs-API.
 *
 * `partnerKeyId` ist die Kennung aus `x-catalog-key-id` (null ohne Kopf),
 * `partnerName` der dazu konfigurierte Name. Das Detail bleibt in beiden
 * Faellen der Partnername.
 */
export function resolveBookingApiOrigin(partner: {
  partnerKeyId?: string | null;
  partnerName?: string | null;
}): ReservationOriginContext {
  return {
    origin:
      partner.partnerKeyId === WEBSITE_PARTNER_KEY_ID
        ? RESERVATION_ORIGINS.website
        : RESERVATION_ORIGINS.api,
    originDetail: partner.partnerName ?? null,
  };
}

/** Uebersetzungsschluessel je Herkunft, im Namensraum `dashboard.reservations`. */
const ORIGIN_LABEL_KEYS: Record<ReservationOrigin, string> = {
  website: "originWebsite",
  team: "originTeam",
  api: "originApi",
};

/**
 * Wie das Detail im Abzeichen erscheint.
 *
 * - `append`: hinter die Beschriftung, "Team - Anna Muster". Stefan will den
 *   Benutzernamen genau so sehen.
 * - `replace`: statt der Beschriftung. Bei der Buchungs-API IST das Detail der
 *   Partnername; "Partner - Partnername" waere doppelt gemoppelt.
 * - `hide`: gar nicht. Das Detail der Webseite ist ein Verkaufskanal samt
 *   Referrer und damit zu lang fuer ein Abzeichen -- es wandert in den Titel
 *   (Mouseover), nicht in den Text.
 */
const ORIGIN_DETAIL_PLACEMENT: Record<ReservationOrigin, "append" | "replace" | "hide"> = {
  website: "hide",
  team: "append",
  api: "replace",
};

function isReservationOrigin(value: string): value is ReservationOrigin {
  return Object.hasOwn(ORIGIN_LABEL_KEYS, value);
}

export type ReservationOriginBadge = {
  /** Schluessel fuer `t()` im Namensraum `dashboard.reservations`. */
  labelKey: string;
  /** Das Detail, soweit es in den Abzeichentext gehoert; sonst null. */
  detail: string | null;
  /** Ob das Detail die Beschriftung ersetzt statt sie zu ergaenzen. */
  detailReplacesLabel: boolean;
  /** Vollstaendiges Detail fuer den Titel (Mouseover); sonst null. */
  title: string | null;
};

/**
 * Welches Abzeichen eine Zeile bekommt.
 *
 * Ist `origin` gesetzt und bekannt, entscheidet sie. Ist sie leer -- also auf
 * jeder Zeile aelter als die Spalte -- bleibt es beim bisherigen Verhalten:
 * ein Abzeichen nur fuer `source === "marketplace"`. Ein unbekannter Wert in
 * `origin` ergibt `null`, damit nie ein leeres Abzeichen erscheint.
 */
export function resolveReservationOriginBadge(reservation: {
  origin?: string | null;
  originDetail?: string | null;
  source?: string | null;
}): ReservationOriginBadge | null {
  const origin = reservation.origin?.trim();

  if (origin) {
    if (!isReservationOrigin(origin)) return null;
    const detail = reservation.originDetail?.trim() || null;
    const placement = ORIGIN_DETAIL_PLACEMENT[origin];
    return {
      labelKey: ORIGIN_LABEL_KEYS[origin],
      detail: placement === "hide" ? null : detail,
      detailReplacesLabel: placement === "replace",
      title: detail,
    };
  }

  // Rueckfall fuer Altbestand: genau die Anzeige von vorher.
  if (reservation.source?.trim() === "marketplace") {
    return {
      labelKey: "sourceMarketplace",
      detail: null,
      detailReplacesLabel: false,
      title: null,
    };
  }

  return null;
}

/**
 * Der Text des Abzeichens. Steht hier und nicht in den Ansichten, damit
 * Tabelle und Karten nicht auseinanderlaufen koennen und ein Test die
 * fertigen Zeichenketten pruefen kann.
 *
 * `translate` ist `t` aus dem Namensraum `dashboard.reservations`.
 */
export function formatReservationOriginBadge(
  badge: ReservationOriginBadge,
  translate: (key: string) => string,
): string {
  if (badge.detail && badge.detailReplacesLabel) return badge.detail;
  const label = translate(badge.labelKey);
  return badge.detail ? `${label} - ${badge.detail}` : label;
}

/** Laenge der Spalte `reservations.origin_detail`. */
export const ORIGIN_DETAIL_MAX_LENGTH = 255;

/** Kuerzt ein Detail auf die Spaltenbreite, damit der Insert nie daran scheitert. */
export function clampOriginDetail(detail: string | null | undefined): string | null {
  const trimmed = detail?.trim();
  if (!trimmed) return null;
  return trimmed.length > ORIGIN_DETAIL_MAX_LENGTH
    ? trimmed.slice(0, ORIGIN_DETAIL_MAX_LENGTH)
    : trimmed;
}
