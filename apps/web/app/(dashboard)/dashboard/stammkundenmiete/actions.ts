"use server";

import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { nanoid } from "nanoid";

import {
  buildReservationAvailabilityPredicate,
  buildReservationOverlapPredicate,
  customerRentalSelfService,
  customers,
  db,
  getBlockingReservationStatuses,
  products,
  reservationItems,
  reservations,
  stores,
} from "@louez/db";

import { auth } from "@/lib/auth";
import { deleteAwaitingSelfServiceJourney, isSelfServiceJourneyDeletable } from "@/lib/reservations/self-service-delete";
import { normalizeStaffPickupAddress } from "@/lib/reservations/self-service-pickup";
import { resolveStaffPickupLocation } from "@/lib/reservations/self-service-pickup-location";
import { createCustomerIntakeToken, decryptCustomerDocument, encryptCustomerDocument } from "@/lib/customer-intake/security";
import { selfServiceTokenExpiresAt } from "@/lib/customer-intake/self-service-expiry";
import { sendEmail } from "@/lib/email/client";
import { logEmail } from "@/lib/email/send";
import { getCurrentStore, hasMenuAccess, hasPermission } from "@/lib/store-context";
import { getStorefrontUrl } from "@/lib/storefront-url";
import { getManualReservationAvailability, getSelfServiceRegularPrice } from "../reservations/actions";
import { getRentalMileageWithOverride, isValidDailyAllowanceKm } from "@/lib/reservations/mileage";

const customerPath = (token: string) => `/eigenstaendige-anmietung/${encodeURIComponent(token)}`;

const escapeHtml = (value: string) => value
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;")
  .replaceAll("'", "&#039;");

async function resolveCustomerLink(storeId: string, journeyId: string) {
  const [row] = await db.select({
    id: customerRentalSelfService.id,
    tokenEncrypted: customerRentalSelfService.tokenEncrypted,
    tokenIv: customerRentalSelfService.tokenIv,
    endDate: customerRentalSelfService.endDate,
    slug: stores.slug,
  }).from(customerRentalSelfService)
    .innerJoin(stores, eq(stores.id, customerRentalSelfService.storeId))
    .where(and(eq(customerRentalSelfService.id, journeyId), eq(customerRentalSelfService.storeId, storeId)))
    .limit(1);
  if (!row) return null;

  if (row.tokenEncrypted && row.tokenIv) {
    try {
      const token = decryptCustomerDocument(row.tokenEncrypted, row.tokenIv).toString("utf8");
      if (/^[A-Za-z0-9_-]{40,100}$/.test(token)) return getStorefrontUrl(row.slug, customerPath(token));
    } catch {
      // Replace an unreadable legacy token below.
    }
  }

  const freshToken = createCustomerIntakeToken();
  const encrypted = encryptCustomerDocument(Buffer.from(freshToken.token, "utf8"));
  await db.update(customerRentalSelfService).set({
    tokenHash: freshToken.hash,
    tokenEncrypted: encrypted.encrypted,
    tokenIv: encrypted.iv,
    tokenExpiresAt: selfServiceTokenExpiresAt(row.endDate),
    updatedAt: new Date(),
  }).where(and(eq(customerRentalSelfService.id, row.id), eq(customerRentalSelfService.storeId, storeId)));
  return getStorefrontUrl(row.slug, customerPath(freshToken.token));
}

export async function getStammkundenmieteOptions() {
  const store = await getCurrentStore();
  if (!store || !hasPermission(store.role, "write")) return { customers: [], products: [], journeys: [] };
  const [customerRows, productRows, journeyRows] = await Promise.all([
    db.query.customers.findMany({ where: eq(customers.storeId, store.id), columns: { id: true, firstName: true, lastName: true, email: true, phone: true }, orderBy: [asc(customers.firstName)] }),
    db.query.products.findMany({ where: and(eq(products.storeId, store.id), eq(products.status, "active")), columns: { id: true, name: true }, orderBy: [asc(products.name)] }),
    db.select({
      id: customerRentalSelfService.id,
      status: customerRentalSelfService.status,
      createdAt: customerRentalSelfService.createdAt,
      startDate: customerRentalSelfService.startDate,
      endDate: customerRentalSelfService.endDate,
      productId: customerRentalSelfService.productId,
      regularRentalPrice: customerRentalSelfService.regularRentalPrice,
      agreedRentalPrice: customerRentalSelfService.agreedRentalPrice,
      customPrice: customerRentalSelfService.customPrice,
      dailyMileageAllowanceKm: customerRentalSelfService.dailyMileageAllowanceKm,
      pickupAddress: customerRentalSelfService.pickupAddress,
      reservationId: customerRentalSelfService.reservationId,
      termsAcceptedAt: customerRentalSelfService.termsAcceptedAt,
      hasPickupSignature: sql<number>`${customerRentalSelfService.pickupSignature} IS NOT NULL`,
      customerFirstName: customers.firstName,
      customerLastName: customers.lastName,
      customerEmail: customers.email,
      productName: products.name,
    }).from(customerRentalSelfService)
      .innerJoin(customers, eq(customers.id, customerRentalSelfService.customerId))
      .innerJoin(products, eq(products.id, customerRentalSelfService.productId))
      .where(eq(customerRentalSelfService.storeId, store.id))
      .orderBy(desc(customerRentalSelfService.createdAt))
      .limit(50),
  ]);
  return {
    customers: customerRows,
    products: productRows,
    journeys: journeyRows.map(({ reservationId, termsAcceptedAt, hasPickupSignature, ...row }) => ({
      ...row,
      // Loeschen nur, solange der Kunde noch nichts getan hat; der Server prueft beim Loeschen erneut.
      deletable: isSelfServiceJourneyDeletable({ status: row.status, reservationId, termsAcceptedAt, pickupSignature: Number(hasPickupSignature) ? "x" : null }),
      createdAt: row.createdAt.toISOString(),
      startDate: row.startDate?.toISOString() ?? null,
      endDate: row.endDate?.toISOString() ?? null,
    })),
  };
}

export async function updateStammkundenmieteLink(input: {
  journeyId: string;
  startDate: string;
  endDate: string;
  agreedPrice?: number;
  /** Freikilometer je Miettag; 0 = unbegrenzt, null = Fahrzeugvorgabe, fehlt = unveraendert. */
  dailyMileageAllowanceKm?: number | null;
  /** Abholort (Freitext); leer/null = keiner, fehlt = unveraendert. */
  pickupAddress?: string | null;
  /** Elvis (GPS-Abholort): Standort vom Handy; ohne ihn wird die Adresse ueber geo.admin.ch umgewandelt. */
  pickupLocation?: { latitude: number; longitude: number } | null;
}) {
  const store = await getCurrentStore();
  if (!store || !hasPermission(store.role, "write")) return { error: "unauthorized" as const };
  const startDate = new Date(input.startDate);
  const endDate = new Date(input.endDate);
  if (!input.journeyId || !Number.isFinite(startDate.getTime()) || !Number.isFinite(endDate.getTime()) || endDate <= startDate) return { error: "invalidDates" as const };

  const [journey] = await db.select({
    id: customerRentalSelfService.id,
    productId: customerRentalSelfService.productId,
    status: customerRentalSelfService.status,
  }).from(customerRentalSelfService).where(and(
    eq(customerRentalSelfService.id, input.journeyId),
    eq(customerRentalSelfService.storeId, store.id),
  )).limit(1);
  if (!journey) return { error: "notFound" as const };
  if (journey.status !== "awaiting_customer") return { error: "alreadyStarted" as const };

  const availability = await checkStammkundenmieteAvailability({
    productId: journey.productId,
    startDate: startDate.toISOString(),
    endDate: endDate.toISOString(),
  });
  if (!("available" in availability) || !availability.available) return { error: "unavailable" as const };
  const regularPrice = await getSelfServiceRegularPrice(store.id, journey.productId, startDate, endDate);
  if (regularPrice === null) return { error: "invalidData" as const };
  const agreedPrice = input.agreedPrice ?? regularPrice;
  if (!Number.isFinite(agreedPrice) || agreedPrice < 0) return { error: "invalidData" as const };
  if (input.dailyMileageAllowanceKm != null && !isValidDailyAllowanceKm(input.dailyMileageAllowanceKm)) return { error: "invalidData" as const };
  const pickup = normalizeStaffPickupAddress(input.pickupAddress);
  if (!pickup.ok) return { error: "invalidData" as const };
  const pickupPoint = input.pickupAddress !== undefined ? await resolveStaffPickupLocation(pickup.value, input.pickupLocation) : null;

  const updated = await db.update(customerRentalSelfService).set({
    startDate,
    endDate,
    lockedDates: true,
    ...(input.dailyMileageAllowanceKm !== undefined ? { dailyMileageAllowanceKm: input.dailyMileageAllowanceKm } : {}),
    // Alte Koordinaten passen nicht mehr zur neuen Adresse: neu aus GPS bzw. geo.admin.ch, sonst keine.
    ...(pickupPoint ? { pickupAddress: pickup.value, pickupLatitude: pickupPoint.pickupLatitude, pickupLongitude: pickupPoint.pickupLongitude } : {}),
    regularRentalPrice: regularPrice.toFixed(2),
    agreedRentalPrice: agreedPrice.toFixed(2),
    customPrice: Math.abs(regularPrice - agreedPrice) >= 0.01,
    updatedAt: new Date(),
  }).where(and(
    eq(customerRentalSelfService.id, journey.id),
    eq(customerRentalSelfService.storeId, store.id),
    eq(customerRentalSelfService.status, "awaiting_customer"),
  ));
  if (!updated[0].affectedRows) return { error: "alreadyStarted" as const };
  return { success: true as const, regularPrice, agreedPrice, pickupGeocode: pickupPoint?.geocode ?? null };
}

export async function previewStammkundenmietePrice(input: { productId: string; startDate: string; endDate: string }) {
  const store = await getCurrentStore();
  if (!store || !hasPermission(store.role, "write")) return { error: "unauthorized" as const };
  const price = await getSelfServiceRegularPrice(store.id, input.productId, new Date(input.startDate), new Date(input.endDate));
  return price === null ? { error: "invalidData" as const } : { success: true as const, price };
}

/**
 * Vorschlag fuer "Inklusive Kilometer": dieselbe Vorgabe, die eine normale
 * Buchung fuer dieses Fahrzeug und diesen Zeitraum bekaeme (Kategorie,
 * Anhaenger unbegrenzt, Stundenmiete-Regel fuer Lieferwagen).
 */
export async function previewStammkundenmieteMileage(input: { productId: string; startDate?: string; endDate?: string }) {
  const store = await getCurrentStore();
  if (!store || !hasPermission(store.role, "write")) return { error: "unauthorized" as const };
  const product = await db.query.products.findFirst({
    where: and(eq(products.id, input.productId), eq(products.storeId, store.id)),
    columns: { id: true },
    with: { category: { columns: { name: true } } },
  });
  if (!product) return { error: "notFound" as const };
  const startDate = input.startDate ? new Date(input.startDate) : null;
  const endDate = input.endDate ? new Date(input.endDate) : null;
  const mileage = getRentalMileageWithOverride([product.category?.name], {
    startDate: startDate && Number.isFinite(startDate.getTime()) ? startDate : null,
    endDate: endDate && Number.isFinite(endDate.getTime()) ? endDate : null,
  });
  return { success: true as const, ...mileage };
}

type RentalPeriod = { startDate: string; endDate: string };

async function getStammkundenmieteAvailability(period: RentalPeriod, productIds: string[]) {
  if (productIds.length === 0) return { success: true as const, vehicles: [] };
  const result = await getManualReservationAvailability({ ...period, productIds });
  if (!result.success) return { error: result.error ?? "errors.invalidData" };

  const holdsByProduct = new Map<string, number>();
  for (const hold of result.fastTrackHolds ?? []) {
    holdsByProduct.set(hold.productId, (holdsByProduct.get(hold.productId) ?? 0) + 1);
  }
  const vehicles = result.availability.products.map((product) => {
    const holdCount = holdsByProduct.get(product.productId) ?? 0;
    const availableQuantity = product.availableQuantity === null
      ? null
      : Math.max(0, product.availableQuantity - holdCount);
    return {
      productId: product.productId,
      available: availableQuantity === null || availableQuantity > 0,
      availableQuantity,
      status: product.status,
      holdCount,
    };
  });
  return { success: true as const, vehicles };
}

export async function checkStammkundenmieteAvailability(input: RentalPeriod & { productId: string }) {
  const result = await getStammkundenmieteAvailability(input, [input.productId]);
  if (!result.success) return { error: result.error };
  const vehicle = result.vehicles.find((item) => item.productId === input.productId);
  if (!vehicle) return { error: "errors.productNotFound" };
  return { success: true as const, ...vehicle };
}

export async function checkStammkundenmieteFleetAvailability(period: RentalPeriod) {
  const store = await getCurrentStore();
  if (!store || !hasPermission(store.role, "write")) return { error: "unauthorized" as const };
  const activeProducts = await db.query.products.findMany({
    columns: { id: true },
    where: and(eq(products.storeId, store.id), eq(products.status, "active")),
  });
  return getStammkundenmieteAvailability(period, activeProducts.map((product) => product.id));
}

export async function getStammkundenmieteConflicts(input: RentalPeriod & { productId: string }) {
  const store = await getCurrentStore();
  if (!store || !hasPermission(store.role, "write")) return { error: "unauthorized" as const };
  const start = new Date(input.startDate);
  const end = new Date(input.endDate);
  if (input.productId?.length !== 21 || !Number.isFinite(start.getTime()) ||
      !Number.isFinite(end.getTime()) || end <= start) {
    return { error: "invalidData" as const };
  }

  const conflicts = await db.selectDistinct({
    id: reservations.id,
    number: reservations.number,
    startDate: reservations.startDate,
    endDate: reservations.endDate,
    firstName: customers.firstName,
    lastName: customers.lastName,
  }).from(reservations)
    .innerJoin(reservationItems, eq(reservationItems.reservationId, reservations.id))
    .innerJoin(products, and(eq(products.id, reservationItems.productId), eq(products.storeId, store.id)))
    .leftJoin(customers, and(eq(customers.id, reservations.customerId), eq(customers.storeId, store.id)))
    .where(and(
      eq(reservations.storeId, store.id),
      eq(products.id, input.productId),
      inArray(reservations.status, getBlockingReservationStatuses(store.settings?.pendingBlocksAvailability ?? true)),
      buildReservationAvailabilityPredicate(db),
      buildReservationOverlapPredicate({ start, end, turnoverBufferMinutes: store.settings?.turnoverBufferMinutes ?? 0 }),
    ))
    .orderBy(asc(reservations.startDate), asc(reservations.number));

  return { success: true as const, conflicts };
}

export async function createStammkundenmieteLink(input: { customerId: string; productId: string; agreedPrice?: number; startDate?: string; endDate?: string; dailyMileageAllowanceKm?: number | null; pickupAddress?: string | null; pickupLocation?: { latitude: number; longitude: number } | null }) {
  const store = await getCurrentStore();
  const user = await auth();
  if (!store || !user?.user?.id || !hasPermission(store.role, "write")) return { error: "unauthorized" as const };
  if (!input.customerId || !input.productId || Boolean(input.startDate) !== Boolean(input.endDate)) return { error: "invalidData" as const };
  if (input.dailyMileageAllowanceKm != null && !isValidDailyAllowanceKm(input.dailyMileageAllowanceKm)) return { error: "invalidData" as const };
  const pickup = normalizeStaffPickupAddress(input.pickupAddress);
  if (!pickup.ok) return { error: "invalidData" as const };
  const [customer, product, storeRecord] = await Promise.all([
    db.query.customers.findFirst({ where: and(eq(customers.id, input.customerId), eq(customers.storeId, store.id)) }),
    db.query.products.findFirst({ where: and(eq(products.id, input.productId), eq(products.storeId, store.id), eq(products.status, "active")) }),
    db.query.stores.findFirst({ where: eq(stores.id, store.id), columns: { slug: true } }),
  ]);
  if (!customer || !product || !storeRecord) return { error: "notFound" as const };
  const startDate = input.startDate ? new Date(input.startDate) : null;
  const endDate = input.endDate ? new Date(input.endDate) : null;
  if (startDate && endDate && (!Number.isFinite(startDate.getTime()) || !Number.isFinite(endDate.getTime()) || endDate <= startDate)) return { error: "invalidDates" as const };
  const regularPrice = startDate && endDate ? await getSelfServiceRegularPrice(store.id, product.id, startDate, endDate) : null;
  if (startDate && endDate) {
    const availability = await checkStammkundenmieteAvailability({ productId: product.id, startDate: startDate.toISOString(), endDate: endDate.toISOString() });
    if (!("available" in availability) || !availability.available) return { error: "unavailable" as const };
  }
  if (input.agreedPrice !== undefined && (regularPrice === null || !Number.isFinite(input.agreedPrice) || input.agreedPrice < 0)) return { error: "invalidData" as const };
  const agreedPrice = input.agreedPrice ?? regularPrice;
  // Elvis (GPS-Abholort): Koordinaten fuer die Fahrzeugstandort-Karte -- GPS vom Handy, sonst geo.admin.ch.
  const pickupPoint = await resolveStaffPickupLocation(pickup.value, input.pickupLocation);
  const linkToken = createCustomerIntakeToken();
  const encrypted = encryptCustomerDocument(Buffer.from(linkToken.token, "utf8"));
  await db.insert(customerRentalSelfService).values({
    id: nanoid(), storeId: store.id, customerId: customer.id, productId: product.id,
    createdByUserId: user.user.id, tokenHash: linkToken.hash, tokenEncrypted: encrypted.encrypted, tokenIv: encrypted.iv,
    tokenExpiresAt: selfServiceTokenExpiresAt(endDate),
    segmentKind: "initial", startDate, endDate, lockedDates: Boolean(startDate && endDate),
    pickupOdometerKm: null, regularRentalPrice: regularPrice?.toFixed(2) ?? null,
    agreedRentalPrice: agreedPrice?.toFixed(2) ?? null,
    customPrice: regularPrice !== null && agreedPrice !== null && Math.abs(regularPrice - agreedPrice) >= 0.01,
    dailyMileageAllowanceKm: input.dailyMileageAllowanceKm ?? null,
    // Abholort nur vom Personal (freiwillig); der Kunde sieht ihn nur zur Information.
    pickupAddress: pickup.value,
    pickupLatitude: pickupPoint.pickupLatitude,
    pickupLongitude: pickupPoint.pickupLongitude,
    status: "awaiting_customer",
  });
  return { success: true as const, url: getStorefrontUrl(storeRecord.slug, customerPath(linkToken.token)), pickupGeocode: pickupPoint.geocode };
}

/**
 * Loescht einen Kundenlink, der noch auf den Kunden wartet (inkl. Token). Ab
 * Unterschrift/Abholung lehnt der Server ab -- unabhaengig davon, ob der Knopf
 * angezeigt wird. Rechte wie Bearbeiten: Schreibrecht und Menue Selbstmiete.
 */
export async function deleteStammkundenmieteLink(journeyId: string) {
  const store = await getCurrentStore();
  if (!store || !hasPermission(store.role, "write") || !(await hasMenuAccess("stammkundenmiete"))) return { error: "unauthorized" as const };
  const result = await deleteAwaitingSelfServiceJourney(db, store.id, journeyId);
  return "success" in result ? { success: true as const } : { error: result.error };
}

export async function recoverStammkundenmieteLink(journeyId: string) {
  const store = await getCurrentStore();
  if (!store || !hasPermission(store.role, "write")) return { error: "unauthorized" as const };
  const url = await resolveCustomerLink(store.id, journeyId);
  return url ? { success: true as const, url } : { error: "notFound" as const };
}

export async function sendStammkundenmieteLink(journeyId: string) {
  const store = await getCurrentStore();
  if (!store || !hasPermission(store.role, "write")) return { error: "unauthorized" as const };
  const [row] = await db.select({
    customerId: customers.id,
    firstName: customers.firstName,
    email: customers.email,
    productName: products.name,
    storeName: stores.name,
  }).from(customerRentalSelfService)
    .innerJoin(customers, eq(customers.id, customerRentalSelfService.customerId))
    .innerJoin(products, eq(products.id, customerRentalSelfService.productId))
    .innerJoin(stores, eq(stores.id, customerRentalSelfService.storeId))
    .where(and(eq(customerRentalSelfService.id, journeyId), eq(customerRentalSelfService.storeId, store.id)))
    .limit(1);
  if (!row?.email) return { error: "notFound" as const };
  const url = await resolveCustomerLink(store.id, journeyId);
  if (!url) return { error: "notFound" as const };

  const subject = `Ihre Selbstmiete - ${row.productName}`;
  const html = `<p>Guten Tag ${escapeHtml(row.firstName)},</p><p>über den folgenden persönlichen Link führen Sie die Anmietung und später die Rückgabe von <strong>${escapeHtml(row.productName)}</strong> durch:</p><p><a href="${escapeHtml(url)}">Selbstmiete öffnen</a></p><p>Bitte speichern Sie diesen Link. Sie benötigen dieselbe Seite später für die Rückgabe.</p><p>Freundliche Grüsse<br>${escapeHtml(row.storeName)}</p>`;
  try {
    const result = await sendEmail({ to: row.email, subject, html, fromName: row.storeName });
    await logEmail({ storeId: store.id, customerId: row.customerId, to: row.email, subject, templateType: "self_service_rental_link", status: "sent", messageId: result?.messageId });
    return { success: true as const, url };
  } catch (error) {
    await logEmail({ storeId: store.id, customerId: row.customerId, to: row.email, subject, templateType: "self_service_rental_link", status: "failed", error: error instanceof Error ? error.message : "unknown" });
    return { error: "emailFailed" as const };
  }
}
