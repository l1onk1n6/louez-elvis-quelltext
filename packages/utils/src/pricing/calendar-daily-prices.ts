/**
 * Calendar-day rate breakdown for day-based rentals. Dates are advanced as
 * calendar dates in the shop timezone, so DST days do not create 23/25-hour
 * billing periods.
 */
export interface CalendarDailyPrice {
  date: string;
  weekday: string;
  price: number;
}

export function getCalendarDailyPrices(params: {
  startDate: Date | string;
  days: number;
  dailyPrice: number;
  weekendDailyPrice?: number | null;
  timezone?: string;
}): CalendarDailyPrice[] {
  const { startDate, days, dailyPrice, timezone = "Europe/Zurich" } = params;
  if (!Number.isFinite(days) || days <= 0) return [];

  const start = startDate instanceof Date ? startDate : new Date(startDate);
  if (Number.isNaN(start.getTime())) return [];
  const parts = new Intl.DateTimeFormat("en-CA", {
    year: "numeric", month: "2-digit", day: "2-digit", timeZone: timezone,
  }).formatToParts(start);
  const getPart = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  const y = Number(getPart("year"));
  const m = Number(getPart("month"));
  const d = Number(getPart("day"));
  if (!y || !m || !d) return [];

  return Array.from({ length: Math.ceil(days) }, (_, offset) => {
    const date = new Date(Date.UTC(y, m - 1, d + offset));
    const weekday = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" }).format(date);
    return {
      date: date.toISOString().slice(0, 10),
      weekday,
      price: dailyPrice,
    };
  });
}
