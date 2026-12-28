import "server-only";

import { db, productSeasonalPricing, products, reservationItems } from "@louez/db";
import { eq, inArray } from "drizzle-orm";

import type { LateReturnProduct } from "./late-return";

type Reader = Pick<typeof db, "select">;

/**
 * Elvis (elvis.17): die Positionen einer oder mehrerer Buchungen mit dem Tagestarif ihrer
 * Produkte (products.price, pricing_mode, base_period_minutes) und deren Saisonpreisen.
 * Freie Positionen ohne Produkt tragen keinen Tagestarif.
 */
export async function loadLateReturnItems(
  reader: Reader,
  reservationIds: string[],
): Promise<Array<{ quantity: number; product: LateReturnProduct | null }>> {
  if (reservationIds.length === 0) return [];
  const rows = await reader
    .select({
      quantity: reservationItems.quantity,
      productId: products.id,
      price: products.price,
      pricingMode: products.pricingMode,
      basePeriodMinutes: products.basePeriodMinutes,
      pricingKind: products.pricingKind,
      stockKind: products.stockKind,
    })
    .from(reservationItems)
    .leftJoin(products, eq(products.id, reservationItems.productId))
    .where(inArray(reservationItems.reservationId, reservationIds));
  const productIds = [...new Set(rows.flatMap((row) => (row.productId ? [row.productId] : [])))];
  const seasons = productIds.length
    ? await reader
        .select({
          productId: productSeasonalPricing.productId,
          startDate: productSeasonalPricing.startDate,
          endDate: productSeasonalPricing.endDate,
          price: productSeasonalPricing.price,
        })
        .from(productSeasonalPricing)
        .where(inArray(productSeasonalPricing.productId, productIds))
    : [];
  return rows.map((row) => ({
    quantity: row.quantity,
    product:
      row.productId && row.price !== null && row.pricingMode !== null
        ? {
            price: row.price,
            pricingMode: row.pricingMode,
            basePeriodMinutes: row.basePeriodMinutes,
            pricingKind: row.pricingKind,
            stockKind: row.stockKind,
            seasons: seasons.filter((season) => season.productId === row.productId),
          }
        : null,
  }));
}
