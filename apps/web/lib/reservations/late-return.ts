/**
 * Elvis (elvis.17, Regel vom 24.12.2026, ueber Stefan): bei der Rueckgabe zaehlt immer das
 * ECHTE Rueckgabedatum.
 *
 * - Zu spaet: bis einschliesslich 60 Minuten nach dem gebuchten Ende ist Kulanz (kostenlos).
 *   Darueber zaehlt jeder angefangene Tag -- 24 Stunden ab dem gebuchten Ende -- als ganzer
 *   Zusatztag (61 min = 1 Tag, 23 h = 1 Tag, 25 h = 2 Tage).
 * - Zusatztage kosten den TAGESTARIF des Fahrzeugs, nicht die Wochen-/Monatsstaffel neu
 *   gerechnet (Woche 240, jeder weitere Tag 39 bzw. 49). Der gebuchte Preis bleibt stehen.
 * - Freikilometer wachsen mit: je Zusatztag die Tagespauschale der Buchung; unbegrenzt bleibt
 *   unbegrenzt.
 * - Frueher zurueck: keine Rueckerstattung, Freikilometer der gebuchten Dauer.
 *
 * Reine Rechnung ohne Datenbank: Server (Rueckgabeprotokoll, Selbstmiete-Rueckgabe) und der
 * Hinweis im Rueckgabe-Assistenten rechnen mit derselben Funktion.
 */

export const LATE_RETURN_GRACE_MS = 60 * 60 * 1000;
export const LATE_RETURN_DAY_MS = 24 * 60 * 60 * 1000;

/** Zusatztage: 0 bis einschliesslich Kulanz, danach jeder angefangene 24-h-Block ab Ende. */
export function countLateReturnDays(bookedEnd: Date, actualReturn: Date): number {
  const late = actualReturn.getTime() - bookedEnd.getTime();
  if (!Number.isFinite(late) || late <= LATE_RETURN_GRACE_MS) return 0;
  return Math.ceil(late / LATE_RETURN_DAY_MS);
}

const BASE_PERIOD_BY_MODE: Record<string, number> = { hour: 60, day: 1440, week: 10080 };

/** Ein Produkt einer Buchung, soweit der Tagestarif davon abhaengt. */
export type LateReturnProduct = {
  /** products.price: der Grundpreis fuer die Grunddauer des Produkts. */
  price: string | number;
  pricingMode: string;
  basePeriodMinutes: number | null;
  pricingKind?: string | null;
  stockKind?: string | null;
  /** Saisonpreise des Produkts (Preis fuer die Grunddauer), Tage einschliesslich. */
  seasons?: ReadonlyArray<{ startDate: string; endDate: string; price: string | number }>;
};

/**
 * Tagestarif eines Produkts: products.price fuer die Grunddauer (base_period_minutes, sonst
 * aus pricing_mode), auf einen Tag umgerechnet. Bei Elvis sind alle Fahrzeuge tageweise
 * bepreist (pricing_mode day, Grunddauer 1440 oder leer) -- der Tagestarif ist dann genau
 * products.price. Festpreise (Transport) und Verbrauchsware tragen keinen Tagestarif.
 * `season` ersetzt den Grundpreis an Tagen mit Saisonpreis.
 */
export function getDailyRate(product: LateReturnProduct, dateKey?: string): number {
  if (product.pricingKind === "fixed") return 0;
  if (product.stockKind && product.stockKind !== "returnable") return 0;
  const basePeriod =
    product.basePeriodMinutes && product.basePeriodMinutes > 0
      ? product.basePeriodMinutes
      : (BASE_PERIOD_BY_MODE[product.pricingMode] ?? 1440);
  const season = dateKey
    ? product.seasons?.find((entry) => dateKey >= entry.startDate && dateKey <= entry.endDate)
    : undefined;
  const price = Number(season ? season.price : product.price);
  if (!Number.isFinite(price) || price <= 0) return 0;
  return Math.round(((price * 1440) / basePeriod) * 100) / 100;
}

const dateKeyIn = (date: Date, timezone?: string) =>
  new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: timezone || "Europe/Zurich",
  }).format(date);

export type LateReturnResult = {
  /** Minuten nach dem gebuchten Ende (negativ = frueher zurueck). */
  minutesLate: number;
  lateDays: number;
  /** Zu spaet, aber innerhalb der Kulanz von 60 Minuten. */
  withinGrace: boolean;
  /** Preis je Zusatztag (alle Positionen zusammen), je Tag. */
  dayRates: number[];
  /** Ein einheitlicher Preis je Zusatztag, sonst null (Saisonwechsel). */
  dailyRate: number | null;
  amount: number;
  /** Zusaetzliche Freikilometer (0 bei unbegrenzt oder ohne Zusatztage). */
  extraAllowanceKm: number;
};

export function computeLateReturn(input: {
  bookedEnd: Date;
  actualReturn: Date;
  items: ReadonlyArray<{ quantity: number; product: LateReturnProduct | null }>;
  /** reservations.daily_mileage_allowance_km; 0 = unbegrenzt. */
  dailyMileageAllowanceKm: number;
  timezone?: string;
}): LateReturnResult {
  const minutesLate = Math.floor(
    (input.actualReturn.getTime() - input.bookedEnd.getTime()) / 60000,
  );
  const lateDays = countLateReturnDays(input.bookedEnd, input.actualReturn);
  const dayRates = Array.from({ length: lateDays }, (_, index) => {
    const dateKey = dateKeyIn(
      new Date(input.bookedEnd.getTime() + index * LATE_RETURN_DAY_MS),
      input.timezone,
    );
    const cents = input.items.reduce((sum, item) => {
      if (!item.product) return sum;
      const quantity = Number.isFinite(item.quantity) && item.quantity > 0 ? item.quantity : 1;
      return sum + Math.round(getDailyRate(item.product, dateKey) * 100) * quantity;
    }, 0);
    return cents / 100;
  });
  const amount = Math.round(dayRates.reduce((sum, rate) => sum + rate * 100, 0)) / 100;
  const dailyRate =
    dayRates.length > 0 && dayRates.every((rate) => rate === dayRates[0]) ? dayRates[0]! : null;
  return {
    minutesLate,
    lateDays,
    withinGrace: lateDays === 0 && minutesLate > 0,
    dayRates,
    dailyRate,
    amount,
    extraAllowanceKm:
      input.dailyMileageAllowanceKm > 0 ? lateDays * input.dailyMileageAllowanceKm : 0,
  };
}

const tage = (n: number) => (n === 1 ? "1 Tag" : `${n} Tage`);

/** Notiz der Nachbelastung, zugleich Rechnungszeile: «Verspätung: 2 Tage à CHF 49.00». */
export function formatLateReturnNote(result: LateReturnResult, currency: string): string {
  return result.dailyRate !== null
    ? `Verspätung: ${tage(result.lateDays)} à ${currency} ${result.dailyRate.toFixed(2)}`
    : `Verspätung: ${tage(result.lateDays)} (${result.dayRates.map((rate) => rate.toFixed(2)).join(" + ")} ${currency})`;
}

/** Hinweis am Schalter vor dem Bestaetigen. */
export function formatLateReturnNotice(result: LateReturnResult, currency: string): string {
  if (result.lateDays > 0) {
    const preis =
      result.dailyRate !== null ? `${currency} ${result.dailyRate.toFixed(2)}` : "Tagestarif";
    return `Verspätet zurück: ${tage(result.lateDays)} à ${preis} = ${currency} ${result.amount.toFixed(2)}`;
  }
  if (result.withinGrace)
    return "Verspätet zurück, aber innerhalb der Kulanz (bis 1 Stunde) – keine Zusatzkosten";
  return "Rechtzeitig zurück – keine Zusatzkosten";
}

/** Kennzeichen der Verspaetungs-Nachbelastung im Notizfeld (wie «Mehrkilometer:%»). */
export const LATE_RETURN_NOTE_PREFIX = "Verspätung:";
