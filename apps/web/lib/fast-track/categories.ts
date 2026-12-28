import "server-only";

import { and, asc, eq } from "drizzle-orm";

import { categories, db, products } from "@louez/db";

import { getMileageCategoryKind } from "@/lib/reservations/mileage";

/**
 * Elvis (elvis.9): die Fahrzeugkategorien, die ein Kunde auf der Datenseite waehlen kann --
 * die Kategorien des Ladens mit mindestens einem aktiven Fahrzeug, ohne Zubehoer und
 * Dienstleistung (Art «none»: Transport, RIPPA). Bis elvis.8 standen hier zwei feste Listen,
 * die nicht zueinander passten (Formular «Transporter Klein/Mittel/Gross», Server «Kleinbus,
 * Transporter L2/L3»): ein Kunde, der «Transporter Mittel» waehlte, wurde abgewiesen.
 */
export async function getIntakeVehicleCategories(storeId: string): Promise<string[]> {
  const rows = await db
    .selectDistinct({ name: categories.name, order: categories.order })
    .from(categories)
    .innerJoin(products, eq(products.categoryId, categories.id))
    .where(and(eq(categories.storeId, storeId), eq(products.status, "active")))
    .orderBy(asc(categories.order), asc(categories.name));
  return [...new Set(rows.map((row) => row.name))].filter(
    (name) => getMileageCategoryKind(name) !== "none",
  );
}
