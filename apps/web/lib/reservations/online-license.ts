import { and, eq } from "drizzle-orm";

import { customerIntakeDocuments, db, marketplaceLicenseUploads, quickRentalRequests } from "@louez/db";

/**
 * Liegt zu dieser Reservierung ein online hochgeladener Fuehrerausweis vor?
 *
 * Zwei Wege fuehren zu einem Upload:
 * - die Online-Buchung (marketplace_license_uploads, direkt an der Reservierung) und
 * - der Fast-Track-Link (customer_intake_documents, an der Schnellmiete-Anfrage,
 *   die beim Umwandeln die Reservierung bekommt).
 *
 * Die Abholung hat frueher nur den ersten Weg gesehen: ein ueber Fast-Track
 * hochgeladener Ausweis galt als fehlend und blockierte die Uebergabe (elvis.21).
 */
export async function hasOnlineLicenseUpload(storeId: string, reservationId: string): Promise<boolean> {
  const [[marketplaceUpload], [intakeUpload]] = await Promise.all([
    db
      .select({ id: marketplaceLicenseUploads.id })
      .from(marketplaceLicenseUploads)
      .where(
        and(
          eq(marketplaceLicenseUploads.storeId, storeId),
          eq(marketplaceLicenseUploads.reservationId, reservationId),
        ),
      )
      .limit(1),
    db
      .select({ id: customerIntakeDocuments.id })
      .from(customerIntakeDocuments)
      .innerJoin(quickRentalRequests, eq(quickRentalRequests.id, customerIntakeDocuments.quickRentalRequestId))
      .where(
        and(
          eq(customerIntakeDocuments.storeId, storeId),
          eq(quickRentalRequests.storeId, storeId),
          eq(quickRentalRequests.reservationId, reservationId),
        ),
      )
      .limit(1),
  ]);
  return Boolean(marketplaceUpload || intakeUpload);
}
