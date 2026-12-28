import type { PricingMode } from "@louez/types";

/**
 * Elvis (G10b): the short unit after a count or a price in the reservation edit
 * ("7+ Tag", "CHF/Tag"), in the dashboard's language. The hook reads it from
 * `dashboard.reservations.manualForm.per*`, the same words the new reservation shows.
 * It used to be the French "h"/"sem"/"j" whatever the language.
 */
export type DurationUnitLabel = (mode: PricingMode) => string;

/** The catalog key of a mode's short unit, under `dashboard.reservations.manualForm`. */
export const durationUnitKey = (mode: PricingMode): "perHour" | "perWeek" | "perDay" =>
  mode === "hour" ? "perHour" : mode === "week" ? "perWeek" : "perDay";

/** Without the dashboard's words (tests, server-side callers): those of the English catalog. */
export const englishDurationUnit: DurationUnitLabel = (mode) =>
  mode === "hour" ? "h" : mode === "week" ? "week" : "d";
