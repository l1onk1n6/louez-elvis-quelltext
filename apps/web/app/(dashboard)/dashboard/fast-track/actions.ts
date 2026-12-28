"use server";
import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { categories, customerIntakeDocuments, customers, db, products, quickRentalRequests, stores, users } from "@louez/db";
import { isOpenFastTrackPeriod } from "@/lib/fast-track/period";
import { auth } from "@/lib/auth";
import { getCurrentStore, hasPermission } from "@/lib/store-context";
import { createCustomerIntakeToken } from "@/lib/customer-intake/security";
import { getStorefrontUrl } from "@/lib/storefront-url";
import { createManualReservation } from "../reservations/actions";
import { calculateDuration, getCalendarDailyPrices, calculateSeasonalAwarePrice } from "@louez/utils";
import { revalidatePath } from "next/cache";

/**
 * Elvis (elvis.9, Stefan 23.12.2026): «Link erstellen» legt immer eine Anfragezeile mit Token an
 * und gibt den funktionierenden Link `/rental-intake/<token>` aus. Bis elvis.8 baute der Knopf im
 * Browser `/rental-request?…` -- eine Seite, die die Ladenschliessung (CLOSED_PATHS) auf die
 * Webseite umleitet: der Kunde sah kein Formular.
 * Kategorie, Zeitraum und Kunde sind optional. Ohne Zeitraum gilt er als offen
 * (`lib/fast-track/period.ts`), ohne Kategorie ordnet das Team spaeter ein Fahrzeug zu.
 */
export type CreateFastTrackResult =
  | { success: true; id: string; intakeUrl: string; createdByName: string }
  | { error: "unauthorized" | "invalidCategory" | "invalidPeriod" | "customerNotFound" };

export async function createFastTrackRequest(input: {
  vehicleCategory?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  customerId?: string | null;
}): Promise<CreateFastTrackResult> {
  const store = await getCurrentStore();
  const session = await auth();
  if (!store || !session?.user?.id || !hasPermission(store.role, "write")) return { error: "unauthorized" as const };
  const vehicleCategory = input.vehicleCategory?.trim() || null;
  if (vehicleCategory) {
    const known = await db.query.categories.findFirst({
      where: and(eq(categories.storeId, store.id), eq(categories.name, vehicleCategory)),
      columns: { id: true },
    });
    if (!known) return { error: "invalidCategory" as const };
  }
  const hasStart = Boolean(input.startDate?.trim());
  const hasEnd = Boolean(input.endDate?.trim());
  let startDate: Date;
  let endDate: Date;
  if (!hasStart && !hasEnd) {
    // Zeitraum nach Absprache: Laenge null (period.ts).
    startDate = new Date();
    endDate = startDate;
  } else {
    startDate = new Date(input.startDate ?? "");
    endDate = new Date(input.endDate ?? "");
    if (!hasStart || !hasEnd || !Number.isFinite(startDate.getTime()) || !Number.isFinite(endDate.getTime()) || endDate <= startDate) {
      return { error: "invalidPeriod" as const };
    }
  }
  const customerId = input.customerId?.trim() || null;
  if (customerId) {
    const customer = await db.query.customers.findFirst({
      where: and(eq(customers.id, customerId), eq(customers.storeId, store.id)),
      columns: { id: true },
    });
    if (!customer) return { error: "customerNotFound" as const };
  }
  const [storeRecord, creator] = await Promise.all([
    db.query.stores.findFirst({ where: eq(stores.id, store.id), columns: { slug: true } }),
    db.query.users.findFirst({ where: eq(users.id, session.user.id), columns: { name: true } }),
  ]);
  if (!storeRecord) return { error: "unauthorized" as const };
  const id = nanoid();
  const intake = createCustomerIntakeToken();
  await db.insert(quickRentalRequests).values({ id, storeId: store.id, customerId, productId: null, vehicleCategory, createdByUserId: session.user.id, startDate, endDate, customerIntakeTokenHash: intake.hash, customerIntakeTokenExpiresAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000), status: "active" });
  revalidatePath("/dashboard/fast-track");
  const intakeUrl = getStorefrontUrl(storeRecord.slug, `/rental-intake/${encodeURIComponent(intake.token)}`);
  return { success: true, id, intakeUrl, createdByName: creator?.name ?? session.user.name ?? "Teammitglied" };
}

/**
 * Elvis (elvis.9): den Zeitraum einer Anfrage festlegen (vor allem «nach Absprache» → fest).
 * Die Loeschfrist der Ausweisbilder folgt dem neuen Ende (+ 56 Tage, wie beim Einreichen).
 */
export async function setFastTrackPeriod(id: string, start: string, end: string) {
  const store = await getCurrentStore();
  if (!store || !hasPermission(store.role, "write")) return { error: "unauthorized" as const };
  const startDate = new Date(start);
  const endDate = new Date(end);
  if (!Number.isFinite(startDate.getTime()) || !Number.isFinite(endDate.getTime()) || endDate <= startDate) {
    return { error: "invalidPeriod" as const };
  }
  const [updated] = await db.update(quickRentalRequests).set({ startDate, endDate }).where(and(
    eq(quickRentalRequests.id, id),
    eq(quickRentalRequests.storeId, store.id),
    eq(quickRentalRequests.status, "active"),
  ));
  if (!updated.affectedRows) return { error: "notFound" as const };
  await db.update(customerIntakeDocuments)
    .set({ deleteAfter: new Date(endDate.getTime() + 56 * 24 * 60 * 60 * 1000) })
    .where(and(eq(customerIntakeDocuments.quickRentalRequestId, id), eq(customerIntakeDocuments.storeId, store.id)));
  revalidatePath("/dashboard/fast-track");
  return { success: true as const };
}

export async function issueCustomerIntakeLink(id: string) {
  const store = await getCurrentStore();
  if (!store || !hasPermission(store.role, "write")) return { error: "unauthorized" as const };
  const [request, storeRecord] = await Promise.all([db.query.quickRentalRequests.findFirst({
    where: and(eq(quickRentalRequests.id, id), eq(quickRentalRequests.storeId, store.id), eq(quickRentalRequests.status, "active")),
  }), db.query.stores.findFirst({ where: eq(stores.id, store.id), columns: { slug: true } })]);
  if (!request || !storeRecord) return { error: "notFound" as const };
  if (request.customerIntakeSubmittedAt) return { error: "alreadySubmitted" as const };
  const intake = createCustomerIntakeToken();
  await db.update(quickRentalRequests).set({ customerIntakeTokenHash: intake.hash, customerIntakeTokenExpiresAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000), customerIntakeSubmittedAt: null }).where(eq(quickRentalRequests.id, request.id));
  return { success: true as const, intakeUrl: getStorefrontUrl(storeRecord.slug, `/rental-intake/${encodeURIComponent(intake.token)}`) };
}


export async function assignFastTrackProduct(id: string, productId: string) {
  const store = await getCurrentStore();
  if (!store || !hasPermission(store.role, "write")) return { error: "unauthorized" as const };
  if (!id || !productId) return { error: "required" as const };
  const [request, product] = await Promise.all([
    db.query.quickRentalRequests.findFirst({
      where: and(eq(quickRentalRequests.id, id), eq(quickRentalRequests.storeId, store.id), eq(quickRentalRequests.status, "active")),
    }),
    db.query.products.findFirst({
      where: and(eq(products.id, productId), eq(products.storeId, store.id)),
      columns: { id: true },
    }),
  ]);
  if (!request || !product) return { error: "notFound" as const };
  // Ein offener Zeitraum reserviert nichts: erst festlegen (elvis.9).
  if (isOpenFastTrackPeriod(request.startDate, request.endDate)) return { error: "periodRequired" as const };
  await db.update(quickRentalRequests).set({ productId }).where(and(
    eq(quickRentalRequests.id, request.id),
    eq(quickRentalRequests.storeId, store.id),
    eq(quickRentalRequests.status, "active"),
  ));
  return { success: true as const };
}

type FastTrackPriceComparison = { kind: "same" | "upgrade" | "downgrade"; selectedPrice: number; requestedCategoryPrice: number; selectedDuration: number };

async function compareFastTrackPrices(storeId: string, requestedCategoryName: string | null, selectedProductId: string, startDate: Date, endDate: Date, timezone?: string) {
  // Elvis (elvis.9): ohne angefragte Kategorie («Fahrzeug nach Absprache») gilt der Preis des
  // gewaehlten Fahrzeugs -- kein Upgrade, kein Downgrade.
  if (!requestedCategoryName) {
    const selected = await db.query.products.findFirst({
      where: and(eq(products.id, selectedProductId), eq(products.storeId, storeId), eq(products.status, "active")),
      columns: { id: true, pricingKind: true, pricingMode: true },
    });
    if (!selected) return { error: "productRequired" as const };
    const selectedDuration = selected.pricingKind === "fixed" ? 1 : calculateDuration(startDate, endDate, selected.pricingMode ?? "day", timezone);
    return { kind: "same", selectedPrice: 0, requestedCategoryPrice: 0, selectedDuration } satisfies FastTrackPriceComparison;
  }
  const requestedCategory = await db.query.categories.findFirst({
    where: and(eq(categories.storeId, storeId), eq(categories.name, requestedCategoryName)),
    columns: { id: true },
  });
  if (!requestedCategory) return { error: "categoryPriceUnavailable" as const };
  const [selected, categoryProducts] = await Promise.all([
    db.query.products.findFirst({
      where: and(eq(products.id, selectedProductId), eq(products.storeId, storeId), eq(products.status, "active")),
      with: { pricingTiers: true, seasonalPricings: { with: { tiers: true } } },
    }),
    db.query.products.findMany({
      where: and(eq(products.storeId, storeId), eq(products.status, "active"), eq(products.categoryId, requestedCategory.id)),
      with: { pricingTiers: true, seasonalPricings: { with: { tiers: true } } },
    }),
  ]);
  if (!selected) return { error: "productRequired" as const };
  if (categoryProducts.length === 0) return { error: "categoryPriceUnavailable" as const };
  const rentalPrice = (product: typeof selected) => {
    const pricingMode = product.pricingMode ?? "day";
    const durationDays = calculateDuration(startDate, endDate, "day", timezone);
    const basePrice = Number(product.price);
    const effectiveBasePrice = product.pricingKind !== "fixed" && pricingMode === "day" && product.weekendDailyPrice != null && durationDays > 0
      ? getCalendarDailyPrices({ startDate, days: durationDays, dailyPrice: basePrice, weekendDailyPrice: Number(product.weekendDailyPrice), timezone }).reduce((sum, day) => sum + day.price, 0) / durationDays
      : basePrice;
    const tiers = (product.pricingTiers ?? []).map((tier, index) => ({ id: tier.id, minDuration: tier.minDuration, discountPercent: tier.discountPercent == null ? 0 : Number(tier.discountPercent), displayOrder: tier.displayOrder ?? index }));
    const rates = (product.pricingTiers ?? []).filter((tier) => tier.period != null && tier.price != null).map((tier, index) => ({ id: tier.id, period: tier.period!, price: Number(tier.price), displayOrder: tier.displayOrder ?? index }));
    const seasons = (product.seasonalPricings ?? []).map((season) => ({
      id: season.id, name: season.name, startDate: season.startDate, endDate: season.endDate,
      basePrice: Number(season.price),
      tiers: (season.tiers ?? []).map((tier, index) => ({ id: tier.id, minDuration: tier.minDuration, discountPercent: tier.discountPercent == null ? 0 : Number(tier.discountPercent), displayOrder: tier.displayOrder ?? index })),
      rates: (season.tiers ?? []).filter((tier) => tier.period != null && tier.price != null).map((tier, index) => ({ id: tier.id, period: tier.period!, price: Number(tier.price), displayOrder: tier.displayOrder ?? index })),
    }));
    return calculateSeasonalAwarePrice({
      timezone, basePrice: effectiveBasePrice, basePeriodMinutes: product.basePeriodMinutes,
      deposit: Number(product.deposit ?? 0), pricingKind: product.pricingKind,
      pricingMode, enforceStrictTiers: product.enforceStrictTiers,
      tiers, rates,
    }, seasons, startDate, endDate, 1).subtotal;
  };
  const selectedPrice = rentalPrice(selected);
  const requestedCategoryPrice = Math.min(...categoryProducts.map(rentalPrice));
  const sameCategory = selected.categoryId === requestedCategory.id;
  const selectedDuration = selected.pricingKind === "fixed" ? 1 : calculateDuration(startDate, endDate, selected.pricingMode ?? "day", timezone);
  const kind = sameCategory ? "same" : selectedPrice > requestedCategoryPrice + 0.009 ? "upgrade" : "downgrade";
  return { kind, selectedPrice, requestedCategoryPrice, selectedDuration } satisfies FastTrackPriceComparison;
}

export async function getFastTrackPriceComparison(id: string, productId: string) {
  const store = await getCurrentStore();
  if (!store || !hasPermission(store.role, "write")) return { error: "unauthorized" as const };
  const request = await db.query.quickRentalRequests.findFirst({ where: and(eq(quickRentalRequests.id, id), eq(quickRentalRequests.storeId, store.id), eq(quickRentalRequests.status, "active")) });
  if (!request) return { error: "notFound" as const };
  return compareFastTrackPrices(store.id, request.vehicleCategory, productId, request.startDate, request.endDate, store.settings?.timezone);
}

export async function convertFastTrackRequest(
  id: string,
  productId: string,
  upgradePricing?: "customer_pays" | "requested_category_price",
  contactReviewed = false,
) {
  const store = await getCurrentStore();
  if (!store || !hasPermission(store.role, "write")) return { error: "unauthorized" as const };
  const request = await db.query.quickRentalRequests.findFirst({
    where: and(eq(quickRentalRequests.id, id), eq(quickRentalRequests.storeId, store.id), eq(quickRentalRequests.status, "active")),
  });
  if (!request) return { error: "notFound" as const };
  if (!request.customerId || !request.customerIntakeSubmittedAt) return { error: "customerDataRequired" as const };
  if (request.submittedContact && contactReviewed !== true) return { error: "contactReviewRequired" as const };
  if (upgradePricing !== undefined && upgradePricing !== "customer_pays" && upgradePricing !== "requested_category_price") return { error: "invalidPricingRule" as const };
  if (isOpenFastTrackPeriod(request.startDate, request.endDate)) return { error: "periodRequired" as const };
  const comparison = await compareFastTrackPrices(store.id, request.vehicleCategory, productId, request.startDate, request.endDate, store.settings?.timezone);
  if ("error" in comparison) return comparison;
  let priceOverride: { unitPrice: number } | undefined;
  if (comparison.kind === "upgrade") {
    if (!upgradePricing) return { error: "upgradePricingRequired" as const };
    if (upgradePricing === "requested_category_price") {
      priceOverride = { unitPrice: comparison.selectedDuration > 0 ? comparison.requestedCategoryPrice / comparison.selectedDuration : comparison.requestedCategoryPrice };
    }
  }

  if (request.submittedContact) {
    const { email, birthDate, ...contact } = request.submittedContact;
    const account = await db.query.customers.findFirst({
      columns: { email: true },
      where: and(eq(customers.id, request.customerId), eq(customers.storeId, store.id)),
    });
    if (!account || account.email.toLowerCase() !== email.toLowerCase()) return { error: "contactReviewRequired" as const };
    const [updated] = await db.update(customers).set({
      ...contact, ...(birthDate ? { birthDate } : {}), country: "CH", updatedAt: new Date(),
    }).where(and(eq(customers.id, request.customerId), eq(customers.storeId, store.id), eq(customers.email, account.email)));
    if (!updated.affectedRows) return { error: "contactReviewRequired" as const };
  }

  // Persist the staff's chosen catalogue item first. The reservation action
  // promotes the matching active hold atomically as it creates the booking.
  await db.update(quickRentalRequests).set({ productId }).where(and(
    eq(quickRentalRequests.id, request.id),
    eq(quickRentalRequests.storeId, store.id),
    eq(quickRentalRequests.status, "active"),
  ));
  const result = await createManualReservation({
    customerId: request.customerId,
    startDate: request.startDate,
    endDate: request.endDate,
    items: [{ productId, quantity: 1, ...(priceOverride ? { priceOverride } : {}) }],
    sendConfirmationEmail: true,
    sendAsQuote: false,
  });
  if (!("success" in result)) return { error: result.error || "reservationFailed" as const };

  // Keep the exact request linked even when another overlapping request exists.
  await db.update(quickRentalRequests).set({
    productId,
    reservationId: result.reservationId,
    status: "converted",
  }).where(and(eq(quickRentalRequests.id, request.id), eq(quickRentalRequests.storeId, store.id)));
  revalidatePath("/dashboard/fast-track");
  revalidatePath("/dashboard/reservations/calendar");
  return { success: true as const, reservationId: result.reservationId };
}

export async function removeFastTrackHold(id: string) {
  const store = await getCurrentStore();
  if (!store || !hasPermission(store.role, "write")) return { error: "unauthorized" as const };
  const result = await db.delete(quickRentalRequests).where(and(eq(quickRentalRequests.id, id), eq(quickRentalRequests.storeId, store.id), eq(quickRentalRequests.status, "active")));
  return { success: true as const, removed: result[0].affectedRows > 0 };
}
