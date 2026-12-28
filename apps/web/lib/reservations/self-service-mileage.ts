import { calculateDuration } from "@louez/utils";

import { applyAgreedDailyAllowance, getRentalMileageWithOverride } from "./mileage";

/**
 * Die Kilometer einer Selbstmiete, wie sie die Reservierung beim Abholen
 * bekommt: die beim Kundenlink abgemachten Freikilometer je Miettag
 * (0 = unbegrenzt), sonst die Vorgabe des Fahrzeugs -- dieselbe Rechnung wie
 * `createSelfServiceReservation`. Die Kundenseite zeigt damit vor dem Abholen,
 * was danach auf Vertrag und Abrechnung steht.
 */
export function getSelfServiceMileage(input: {
  categoryName: string | null | undefined;
  startDate: Date | null;
  endDate: Date | null;
  agreedDailyAllowanceKm: number | null;
  timezone?: string;
}) {
  const mileage = applyAgreedDailyAllowance(
    getRentalMileageWithOverride([input.categoryName], { startDate: input.startDate, endDate: input.endDate }),
    input.agreedDailyAllowanceKm,
  );
  const unlimited = mileage.dailyMileageAllowanceKm === 0;
  const rentalDays = input.startDate && input.endDate && input.endDate > input.startDate
    ? calculateDuration(input.startDate, input.endDate, "day", input.timezone)
    : null;
  return {
    ...mileage,
    unlimited,
    includedTotalKm: unlimited || rentalDays === null ? null : mileage.dailyMileageAllowanceKm * rentalDays,
    rentalDays,
  };
}
