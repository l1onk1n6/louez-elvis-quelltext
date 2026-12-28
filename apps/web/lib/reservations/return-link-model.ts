import {
  OPERATING_HOURS_PHOTO_LABEL,
  REQUIRED_INSPECTION_PHOTO_LABELS,
  isRippaAccessory,
  usesOperatingHours,
} from "@/lib/reservations/inspection-evidence";
import { expandInspectionLines } from "@/lib/reservations/inspection-lines";
import { requiresOdometerForCategory } from "@/lib/reservations/mileage";

/**
 * Elvis (elvis.19, Stefan 28.12.2026): Rueckgabe durch den Kunden per Link.
 *
 * Ohne DB-Zugriff, damit Seite, Server und Test dieselbe Regel lesen: wann ein Link gilt
 * und welche Angaben das Rueckgabeformular je Position verlangt. Die Pflichten sind die des
 * Rueckgabeprotokolls im Dashboard (createInspection/completeInspection): Fahrzeuge die fuenf
 * Ansichten, Bagger den Betriebsstundenstand mit Foto der Anzeige, RIPPA-Zubehoer nichts;
 * ein Kilometerstand, sobald eine Position ein Fahrzeug mit Tacho ist.
 */

/** Ein Link gilt bis 7 Tage nach dem gebuchten Mietende -- mindestens 7 Tage ab Erstellung. */
export const RETURN_LINK_GRACE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

export function returnLinkExpiresAt(endDate: Date, now: Date = new Date()): Date {
  const base = Math.max(endDate.getTime(), now.getTime());
  return new Date(base + RETURN_LINK_GRACE_DAYS * DAY_MS);
}

/** Der Pfad der Kundenseite unter dem Laden. */
export const returnLinkPath = (token: string) => `/rueckgabe/${encodeURIComponent(token)}`;

/** Ein Token, wie createCustomerIntakeToken es erzeugt (32 Bytes base64url = 43 Zeichen). */
export const isReturnLinkTokenShape = (token: unknown): token is string =>
  typeof token === "string" && /^[A-Za-z0-9_-]{40,100}$/.test(token);

export type ReturnLinkState = {
  expiresAt: Date;
  revokedAt: Date | null;
  usedAt: Date | null;
};

/** Gueltig heisst: nicht benutzt, nicht zurueckgezogen, nicht abgelaufen. */
export function isReturnLinkUsable(link: ReturnLinkState, now: Date = new Date()): boolean {
  return !link.usedAt && !link.revokedAt && link.expiresAt.getTime() > now.getTime();
}

export type ReturnSectionKind = "vehicle" | "metered" | "accessory";

export type ReturnSection = {
  /** Die Zeile des Protokolls (inspection-lines): Position, bei einer Einheit `<Position>-<Einheit>`. */
  key: string;
  reservationItemId: string;
  productUnitId: string | null;
  title: string;
  kind: ReturnSectionKind;
  /** Pflichtfotos, in dieser Reihenfolge angezeigt. */
  photoLabels: string[];
  /** Weitere Fotos erlaubt (Bagger und Zubehoer, wie die Selbstmiete). */
  allowsAdditionalPhotos: boolean;
  /** Betriebsstunden bei der Abholung (Bagger); die Rueckgabe darf nicht darunter liegen. */
  pickupOperatingHours: number | null;
};

export type ReturnForm = {
  requiresOdometer: boolean;
  /** Kilometerstand bei der Abholung, falls im Abholprotokoll erfasst. */
  pickupOdometerKm: number | null;
  sections: ReturnSection[];
};

export type ReturnFormLineInput = {
  id: string;
  quantity: number;
  productName: string;
  categoryName: string | null;
};

export type ReturnFormRefusal = "no_inspectable_lines" | "metered_without_unit";

/**
 * Das Formular einer Buchung aus ihren Katalogpositionen (freie Positionen vorher entfernen).
 * Ein Bagger mit Menge > 1 ohne zugewiesene Einheit laesst sich auch im Dashboard nicht
 * protokollieren (createInspection) -- dann gibt es keinen Link.
 */
export function buildReturnForm(input: {
  items: readonly ReturnFormLineInput[];
  assignedUnitsByItemId: ReadonlyMap<string, ReadonlyArray<{ productUnitId: string; identifier: string }>>;
  pickupOdometerKm: number | null;
  pickupOperatingHoursByLine: ReadonlyMap<string, number>;
}): ReturnForm | { refused: ReturnFormRefusal } {
  const lines = expandInspectionLines(input.items, input.assignedUnitsByItemId);
  if (lines.length === 0) return { refused: "no_inspectable_lines" };
  const sections: ReturnSection[] = [];
  for (const line of lines) {
    const category = line.item.categoryName;
    const kind: ReturnSectionKind = usesOperatingHours(category)
      ? "metered"
      : isRippaAccessory(category)
        ? "accessory"
        : "vehicle";
    if (kind === "metered" && !line.productUnitId && line.quantity > 1) {
      return { refused: "metered_without_unit" };
    }
    sections.push({
      key: line.id,
      reservationItemId: line.reservationItemId,
      productUnitId: line.productUnitId,
      title: line.unitIdentifier ? `${line.item.productName} (${line.unitIdentifier})` : line.item.productName,
      kind,
      photoLabels:
        kind === "vehicle"
          ? [...REQUIRED_INSPECTION_PHOTO_LABELS]
          : kind === "metered"
            ? [OPERATING_HOURS_PHOTO_LABEL]
            : [],
      allowsAdditionalPhotos: kind !== "vehicle",
      pickupOperatingHours: input.pickupOperatingHoursByLine.get(line.id) ?? null,
    });
  }
  return {
    requiresOdometer: input.items.some((item) => requiresOdometerForCategory(item.categoryName)),
    pickupOdometerKm: input.pickupOdometerKm,
    sections,
  };
}

/** Wortlaut fuer Elvis, wenn eine Buchung keinen Link bekommen kann. */
export const RETURN_FORM_REFUSAL_TEXT: Record<ReturnFormRefusal, string> = {
  no_inspectable_lines:
    "Diese Buchung hat keine Katalogposition, die sich protokollieren lässt.",
  metered_without_unit:
    "Ein Gerät mit Betriebsstunden ist mehrfach gebucht, ohne zugewiesene Einheiten. Bitte zuerst die Einheiten zuweisen.",
};

/** Die Markierung in Protokoll und Verlauf (Stefan: «klar kennzeichnen»). */
export const CUSTOMER_RETURN_LINK_LABEL = "Rückgabe durch Kunde per Link";
/** `source` in den Verlaufseintraegen und Zahlungen. */
export const CUSTOMER_RETURN_LINK_SOURCE = "customer_return_link";
/** `email_logs.template_type` der drei Mails. */
export const RETURN_LINK_EMAIL_TEMPLATE = "reservation_return_link";
export const RETURN_LINK_CONFIRMATION_TEMPLATE = "reservation_return_link_confirmation";
export const RETURN_LINK_OWNER_TEMPLATE = "reservation_return_link_owner";
