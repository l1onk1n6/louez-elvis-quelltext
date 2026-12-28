import { categories, db, products, type Transaction } from "@louez/db";
import { and, eq } from "drizzle-orm";
import { isRippaAccessory, usesOperatingHours } from "./inspection-evidence";

export async function getRentalInspectionKind(storeId: string, productId: string, database: Pick<Transaction, "select"> = db) {
  const [product] = await database
    .select({ categoryName: categories.name })
    .from(products)
    .leftJoin(categories, and(eq(categories.id, products.categoryId), eq(categories.storeId, storeId)))
    .where(and(eq(products.id, productId), eq(products.storeId, storeId)))
    .limit(1);
  if (usesOperatingHours(product?.categoryName)) return "rippa" as const;
  if (isRippaAccessory(product?.categoryName)) return "accessory" as const;
  return "vehicle" as const;
}
