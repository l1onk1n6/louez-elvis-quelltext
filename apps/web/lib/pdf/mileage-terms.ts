import type { Locale } from "@/i18n/config";
import { getConfiguredFormatLocale } from "@/lib/i18n/configured-format-locale";

interface RentalMileageTerms {
  dailyMileageAllowanceKm?: number;
  mileageRatePerKm?: string;
}

export function formatRentalMileageTerms(
  mileage: RentalMileageTerms | undefined,
  locale: Locale,
  currency: string,
): string | null {
  if (!mileage || mileage.dailyMileageAllowanceKm == null) return null;
  const { dailyMileageAllowanceKm, mileageRatePerKm } = mileage;
  const rate = Number(mileageRatePerKm);

  // Unbegrenzt wird VOR dem Preis geprueft. Anhaenger tragen Preis 0 und
  // fielen bis zum 12.12.2026 in den Zweig darunter -- auf ihrem Vertrag
  // stand dann gar nichts zu den Kilometern, obwohl "unbegrenzt" die Zusage
  // ist, die Elvis gibt.
  if (dailyMileageAllowanceKm === 0) {
    if (locale === "de") return "Unbegrenzte Kilometer.";
    if (locale === "fr") return "Kilométrage illimité.";
    return "Unlimited mileage.";
  }

  // Ohne gueltigen Preis laesst sich kein Satz bilden, der etwas aussagt.
  if (!Number.isFinite(rate) || rate <= 0) return null;

  const formattedRate = new Intl.NumberFormat(getConfiguredFormatLocale(locale).intl, {
    style: "currency",
    currency,
  }).format(rate);

  if (locale === "de") {
    return "Pro Miettag sind " + dailyMileageAllowanceKm + " km inklusive. Mehrkilometer werden bei der Rückgabe mit " + formattedRate + " pro km berechnet.";
  }
  if (locale === "fr") {
    return dailyMileageAllowanceKm + " km sont inclus par jour de location. Les kilomètres supplémentaires sont facturés au retour à " + formattedRate + " par km.";
  }
  return dailyMileageAllowanceKm + " km are included per rental day. Extra kilometres are charged on return at " + formattedRate + " per km.";
}
