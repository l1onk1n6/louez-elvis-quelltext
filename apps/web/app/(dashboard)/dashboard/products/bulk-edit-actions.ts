"use server";

import { and, eq, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { revalidatePath } from "next/cache";
import { categories, db, productCategories, products } from "@louez/db";
import { currentUserHasPermission, getCurrentStore } from "@/lib/store-context";

export async function bulkEditProducts(formData: FormData) {
  const store = await getCurrentStore();
  if (!store || !(await currentUserHasPermission("manage_settings"))) return;
  const ids = Array.from(new Set(formData.getAll("productIds").map(String).filter(Boolean)));
  if (ids.length === 0 || ids.length > 500) return;

  const updates: {
    price?: string;
    weekendDailyPrice?: string | null;
    deposit?: string;
    description?: string;
    status?: "draft" | "active" | "archived";
    updatedAt: Date;
  } = { updatedAt: new Date() };
  const price = String(formData.get("price") ?? "").trim();
  const weekendMode = String(formData.get("weekendDailyPriceMode") ?? "unchanged");
  const weekendPrice = String(formData.get("weekendDailyPrice") ?? "").trim();
  const deposit = String(formData.get("deposit") ?? "").trim();
  const quantity = String(formData.get("quantity") ?? "").trim();
  const description = String(formData.get("description") ?? "");
  const status = String(formData.get("status") ?? "");
  const categoryId = String(formData.get("categoryId") ?? "__unchanged__");

  if (price) { const value = Number(price); if (!Number.isFinite(value) || value < 0) return; updates.price = value.toFixed(2); }
  if (weekendMode === "clear") updates.weekendDailyPrice = null;
  if (weekendMode === "set") { const value = Number(weekendPrice); if (!weekendPrice || !Number.isFinite(value) || value < 0) return; updates.weekendDailyPrice = value.toFixed(2); }
  if (deposit) { const value = Number(deposit); if (!Number.isFinite(value) || value < 0) return; updates.deposit = value.toFixed(2); }
  // v3: a product with unit tracking counts its stock from its units (effectiveProductQuantitySql),
  // its quantity column is not read -- the bulk stock goes to products without unit tracking only,
  // as updateProduct writes it (`...(!trackUnits ? { quantity } : {})`).
  let manualQuantity: number | null = null;
  if (quantity) { const value = Number(quantity); if (!Number.isInteger(value) || value < 0) return; manualQuantity = value; }
  if (description.trim()) updates.description = description;
  if (status === "draft" || status === "active" || status === "archived") updates.status = status;

  const owned = await db.query.products.findMany({
    where: and(eq(products.storeId, store.id), inArray(products.id, ids)),
    columns: { id: true },
  });
  const ownedIds = owned.map((product) => product.id);
  if (ownedIds.length === 0) return;

  await db.transaction(async (tx) => {
    if (Object.keys(updates).length > 1) {
      await tx.update(products).set(updates).where(and(eq(products.storeId, store.id), inArray(products.id, ownedIds)));
    }
    if (manualQuantity !== null) {
      await tx.update(products).set({ quantity: manualQuantity, updatedAt: new Date() })
        .where(and(eq(products.storeId, store.id), inArray(products.id, ownedIds), eq(products.trackUnits, false)));
    }
    if (categoryId !== "__unchanged__") {
      let validCategoryId: string | null = null;
      if (categoryId !== "__none__") {
        const category = await tx.query.categories.findFirst({
          where: and(eq(categories.id, categoryId), eq(categories.storeId, store.id)),
          columns: { id: true },
        });
        if (!category) throw new Error("Invalid category");
        validCategoryId = category.id;
      }
      for (const productId of ownedIds) {
        await tx.delete(productCategories).where(eq(productCategories.productId, productId));
        if (validCategoryId) {
          await tx.insert(productCategories).values({ id: nanoid(), productId, categoryId: validCategoryId, position: 0 });
        }
        await tx.update(products).set({ categoryId: validCategoryId, updatedAt: new Date() })
          .where(and(eq(products.id, productId), eq(products.storeId, store.id)));
      }
    }
  });
  revalidatePath("/dashboard/products");
  revalidatePath("/dashboard/products/sammelbearbeitung");
}
