"use server";

import { createHash, randomUUID } from "node:crypto";
import { customerContactSchema } from "@louez/validations";
import { normalizePhoneNumber } from "@/lib/sms/phone";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { customerRentalSelfService, customers, db, payments, reservationActivity, reservations, stores } from "@louez/db";
import { decryptCustomerDocument, encryptCustomerDocument, createCustomerIntakeToken } from "@/lib/customer-intake/security";
import { selfServiceTokenExpiresAt } from "@/lib/customer-intake/self-service-expiry";
import { createSelfServiceReservation, getSelfServiceRegularPrice } from "../../../../(dashboard)/dashboard/reservations/actions";
import { generateContract } from "@/lib/pdf/generate";
import { sendSelfServiceStartedEmail } from "@/lib/email/self-service-started";
import { generateInvoiceForPayment } from "@/lib/invoicing/service";
import { sendMileageInvoiceEmail } from "@/lib/invoicing/mileage-invoice-email";
import { getTwintRentalPayment } from "@/lib/invoicing/twint-rental-payment";
import { log } from "@/lib/evlog";
import { getStorefrontUrl } from "@/lib/storefront-url";
import { getIncludedRentalKilometres } from "@/lib/reservations/mileage";
import { computeLateReturn, formatLateReturnNote } from "@/lib/reservations/late-return";
import { loadLateReturnItems } from "@/lib/reservations/late-return.server";
import { lockOngoingSelfServiceParent, lockSelfServiceFamily, revokeUnbookedSelfServiceMembers } from "@/lib/reservations/self-service-lifecycle";
import { validateOdometerAgainstPreviousReturn } from "@/lib/reservations/odometer";

import { getRentalInspectionKind } from "@/lib/reservations/rental-operating-hours";
import { isValidStoreSlugInput, journeyBelongsToStore } from "@/lib/reservations/self-service-store-scope";
import { pickupLocationForCustomerSubmit } from "@/lib/reservations/self-service-pickup";
import { wellFormedPngDataUrlBytes } from "@/lib/pdf/png-check";
import {
  ADDITIONAL_INSPECTION_PHOTO_LABEL,
  isOperatingHours,
  OPERATING_HOURS_PHOTO_LABEL,
  REQUIRED_INSPECTION_PHOTO_LABELS as requiredLabels,
  DEPARTURE_PHOTO_LABELS as departureLabels,
} from "@/lib/reservations/inspection-evidence";
type Evidence = { caption: string; dataUrl: string };

function validProtocolPhotos(photos: unknown, metered: boolean, returning: boolean, accessory: boolean): boolean {
  if (!Array.isArray(photos) || photos.length > 10) return false;
  // Bei der Abholung eines Fahrzeugs gehoert der Fuehrerausweis dazu --
  // dieselbe Pflicht wie im Dashboard seit dem 10.12.2026 und Abschnitt 2
  // der AGB. Im Selbstbedienungsweg steht niemand daneben, der ihn
  // kontrollieren koennte; das Foto ist hier der einzige Beleg.
  const required: readonly string[] = accessory
    ? []
    : metered
      ? [OPERATING_HOURS_PHOTO_LABEL]
      : returning
        ? requiredLabels
        : departureLabels;
  if (!accessory && !metered && !returning && photos.length !== required.length) return false;
  if (!photos.every((photo) =>
    photo && typeof photo.dataUrl === "string" &&
    (required.includes(photo.caption) || ((metered || accessory) && photo.caption === ADDITIONAL_INSPECTION_PHOTO_LABEL)) &&
    isValidPrivatePhoto(photo.dataUrl)
  )) return false;
  return required.every((label) => photos.some((photo) => photo.caption === label));
}
function isValidPrivatePhoto(dataUrl: string) {
  const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl);
  if (!match || dataUrl.length > 4_000_000) return false;
  const bytes = Buffer.from(match[2]!, "base64");
  if (bytes.length < 100) return false;
  return match[1]!.toLowerCase() === "png"
    ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    : match[1]!.toLowerCase() === "jpeg"
      ? bytes[0] === 0xff && bytes[1] === 0xd8
      : bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
}

/** Store-Kennung zum Kuerzel aus dem Pfad; null, wenn es den Store nicht gibt. */
async function findStoreIdBySlug(storeSlug: string): Promise<string | null> {
  if (!isValidStoreSlugInput(storeSlug)) return null;
  const store = await db.query.stores.findFirst({ columns: { id: true }, where: eq(stores.slug, storeSlug) });
  return store?.id ?? null;
}

export async function submitStammkundenmiete(storeSlug: string, token: string, input: {
  firstName: string; lastName: string; email: string; phone: string; address: string;
  postalCode: string; city: string; birthDate: string; startDate: string; endDate: string;
  pickupOdometerKm?: number;
  operatingHours?: number;
  /** Seit v2.3.1-elvis.12 ohne Wirkung: den Abholort traegt nur das Personal ein. */
  pickupAddress?: string;
  pickupLatitude?: number | null;
  pickupLongitude?: number | null;
  photos?: Evidence[];
  paymentMethod?: "cash" | "twint" | "transfer";
  acceptedTerms: boolean; signature: string;
}) {
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{40,100}$/.test(token)) return { error: "Ungültiger Link." };
  const pickupSignatureMatch = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(input.signature ?? "");
  // Elvis (G8a): nur ein vollstaendiges PNG; ein kaputtes legte beim Vertrag die Instanz lahm.
  const pickupSignatureBytes = pickupSignatureMatch ? wellFormedPngDataUrlBytes(input.signature) : null;
  if (!input.acceptedTerms || !input.firstName?.trim() || !input.lastName?.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email) || !pickupSignatureBytes || pickupSignatureBytes.length < 100 || !pickupSignatureBytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) || input.signature.length > 1_000_000) return { error: "Bitte füllen Sie alle Pflichtfelder aus und unterschreiben Sie." };
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const [journey] = await db.select().from(customerRentalSelfService).where(and(eq(customerRentalSelfService.tokenHash, tokenHash), sql`${customerRentalSelfService.tokenExpiresAt} > NOW()`, eq(customerRentalSelfService.status, "awaiting_customer"))).limit(1);
  if (!journey || !journeyBelongsToStore(journey.storeId, await findStoreIdBySlug(storeSlug))) return { error: "Dieser Link ist abgelaufen oder wurde bereits verwendet." };
  const customerPhone = journey.segmentKind === "initial" ? normalizePhoneNumber(input.phone ?? "", "CH") : null;
  if (journey.segmentKind === "initial" && !customerContactSchema.safeParse({ ...input, phone: customerPhone }).success) {
    return { error: "Bitte geben Sie eine gültige Telefonnummer und Ihre vollständige Adresse mit Strasse, PLZ und Ort ein." };
  }
  const paymentMethod = journey.segmentKind === "extension" ? journey.preferredPaymentMethod : input.paymentMethod;
  if (!paymentMethod || !["cash", "twint", "transfer"].includes(paymentMethod)) return { error: "Bitte wählen Sie eine Zahlungsart." };
  // Abholort: nur der vom Personal eingetragene Wert (freiwillig). Was der Kunde
  // mitschickt, wird nicht gelesen (v2.3.1-elvis.12).
  const { pickupAddress, pickupLatitude, pickupLongitude } = pickupLocationForCustomerSubmit(journey);
  const kind = await getRentalInspectionKind(journey.storeId, journey.productId);
  const metered = journey.pickupOperatingHours !== null || kind === "rippa";
  const accessory = !metered && kind === "accessory";
  const pickupHours = journey.segmentKind === "initial" ? input.operatingHours : Number(journey.pickupOperatingHours);
  if (metered && !isOperatingHours(pickupHours)) return { error: "Bitte geben Sie einen gültigen Betriebsstundenstand ein." };
  const pickupOdometerKm = journey.segmentKind === "initial" ? input.pickupOdometerKm : journey.pickupOdometerKm;
  if (!metered && !accessory && (!Number.isInteger(pickupOdometerKm) || pickupOdometerKm! < 0)) return { error: "Bitte geben Sie den aktuellen Kilometerstand bei der Abholung ein." };
  if (journey.segmentKind === "initial") {
    if (!validProtocolPhotos(input.photos, metered, false, accessory)) {
      return { error: metered ? "Bitte laden Sie ein gültiges Foto der Betriebsstundenanzeige hoch." : "Bitte laden Sie die fünf vorgeschriebenen Fahrzeugfotos und ein Foto Ihres Führerausweises hoch." };
    }
    if (Buffer.byteLength(JSON.stringify(input.photos), "utf8") > 18_000_000) return { error: "Die Fahrzeugfotos sind zusammen zu gross. Bitte verwenden Sie andere Aufnahmen." };
    const odometerValidation = metered || accessory ? null : await validateOdometerAgainstPreviousReturn({
      storeId: journey.storeId,
      productIds: [journey.productId],
      odometerKm: pickupOdometerKm!,
    });
    if (odometerValidation && !odometerValidation.valid) return { error: `Der Kilometerstand darf nicht niedriger als der zuletzt erfasste Rückgabestand von ${odometerValidation.previousReturnOdometerKm?.toLocaleString("de-CH")} km sein.` };
  }
  const startDate = journey.lockedDates ? journey.startDate : new Date(input.startDate);
  const endDate = journey.lockedDates ? journey.endDate : new Date(input.endDate);
  if (!startDate || !endDate || !Number.isFinite(startDate.getTime()) || !Number.isFinite(endDate.getTime()) || endDate <= startDate || (journey.lockedDates && (new Date(input.startDate).getTime() !== startDate.getTime() || new Date(input.endDate).getTime() !== endDate.getTime()))) return { error: "Der Mietzeitraum ist ungültig." };
  if (journey.segmentKind === "extension" && startDate.getTime() > Date.now()) return { error: "Die aktuelle Mietdauer muss zuerst ablaufen." };
  if (journey.priceRequiresConfirmation && journey.agreedRentalPrice === null) {
    return { error: "Der Preis für diese Verlängerung wird noch durch die Vermietung bestätigt." };
  }
  const calculatedPrice = journey.agreedRentalPrice === null ? await getSelfServiceRegularPrice(journey.storeId, journey.productId, startDate, endDate) : Number(journey.agreedRentalPrice);
  if (calculatedPrice === null) return { error: "Der Mietpreis konnte nicht berechnet werden." };
  const pickupEvidence = journey.segmentKind === "initial" ? encryptCustomerDocument(Buffer.from(JSON.stringify(input.photos), "utf8")) : null;

  const prepared = await db.transaction(async (tx) => {
    if (!(await lockOngoingSelfServiceParent(tx, journey))) return false;
    const claim = await tx.update(customerRentalSelfService).set({ status: "processing", updatedAt: new Date() }).where(and(eq(customerRentalSelfService.id, journey.id), eq(customerRentalSelfService.status, "awaiting_customer")));
    if (!claim[0].affectedRows) return false;
    await tx.update(customerRentalSelfService).set({ pickupOperatingHours: metered ? pickupHours!.toFixed(2) : null, pickupOdometerKm: metered || accessory ? null : pickupOdometerKm!, pickupAddress, pickupLatitude, pickupLongitude, returnAddress: null, returnLatitude: null, returnLongitude: null, pickupSignature: input.signature, pickupEvidenceEncrypted: pickupEvidence?.encrypted ?? journey.pickupEvidenceEncrypted, pickupEvidenceIv: pickupEvidence?.iv ?? journey.pickupEvidenceIv, termsAcceptedAt: new Date(), preferredPaymentMethod: paymentMethod, regularRentalPrice: journey.regularRentalPrice ?? calculatedPrice.toFixed(2), agreedRentalPrice: calculatedPrice.toFixed(2), updatedAt: new Date() }).where(eq(customerRentalSelfService.id, journey.id));
    if (journey.segmentKind === "initial") {
      await tx.update(customers).set({ firstName: input.firstName.trim(), lastName: input.lastName.trim(), phone: customerPhone ?? (input.phone.trim() || null), address: input.address.trim() || null, postalCode: input.postalCode.trim() || null, city: input.city.trim() || null, birthDate: input.birthDate || null, updatedAt: new Date() }).where(and(eq(customers.id, journey.customerId), eq(customers.storeId, journey.storeId)));
    }
    return true;
  }, { isolationLevel: "read committed" });
  if (!prepared) return { error: "Dieser Link wird bereits verarbeitet. Bitte laden Sie die Seite erneut." };

  let reservationId: string | null = null;
  try {
    const created = await createSelfServiceReservation(token, startDate.toISOString(), endDate.toISOString());
    if (created.success && created.reservationId) reservationId = created.reservationId;
  } catch {
    // A post-commit notification failure must not undo a finished pickup.
    const current = await db.query.customerRentalSelfService.findFirst({
      columns: { reservationId: true },
      where: and(eq(customerRentalSelfService.id, journey.id), eq(customerRentalSelfService.status, "active")),
    });
    reservationId = current?.reservationId ?? null;
  }
  if (!reservationId) {
    await db.update(customerRentalSelfService).set({
      status: "awaiting_customer",
      pickupSignature: null,
      pickupEvidenceEncrypted: null,
      pickupEvidenceIv: null,
      termsAcceptedAt: null,
      updatedAt: new Date(),
    }).where(and(
      eq(customerRentalSelfService.id, journey.id),
      eq(customerRentalSelfService.status, "processing"),
      isNull(customerRentalSelfService.reservationId),
    ));
    return { error: "Die Reservierung konnte nicht erstellt werden. Bitte wenden Sie sich an den Vermieter." };
  }
  let contractDocument: { fileName: string; fileUrl: string } | null = null;
  try {
    const contract = await generateContract({ reservationId });
    const pdfBase64 = contract?.fileUrl.split(",").at(-1);
    if (contract && pdfBase64) contractDocument = { fileName: contract.fileName, fileUrl: contract.fileUrl };
    if (pdfBase64) await db.update(customerRentalSelfService).set({ contractSha256: createHash("sha256").update(Buffer.from(pdfBase64, "base64")).digest("hex"), updatedAt: new Date() }).where(eq(customerRentalSelfService.id, journey.id));
  } catch (error) { console.error("Self-service contract generation failed", error); }
  // «Ihre Miete läuft» (G8b): v3 schickt bei der Selbstmiete keine Buchungsbestätigung (Befund 2026-0040), der Kunde bekommt
  // statt dessen diese Mitteilung mit Vertrag und Rückgabezeit. Ein Fehler beim Versand darf die Abholung nicht rückgängig machen.
  try {
    await sendSelfServiceStartedEmail({ reservationId, segmentKind: journey.segmentKind, rentalUrl: getStorefrontUrl(storeSlug, `/eigenstaendige-anmietung/${encodeURIComponent(token)}`), contract: contractDocument });
  } catch (error) { console.error("Self-service started notice failed", error); }
  const twintPayment = paymentMethod === "twint"
    ? await prepareStammkundenTwintPayment(storeSlug, token)
    : null;
  return { success: true as const, reservationId, twintPayment };
}

export async function prepareStammkundenTwintPayment(storeSlug: string, token: string) {
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{40,100}$/.test(token)) {
    return { status: "unavailable" } as const;
  }
  try {
    const journey = await db.query.customerRentalSelfService.findFirst({
      columns: { id: true, reservationId: true, storeId: true, customerId: true, productId: true },
      where: and(
        eq(customerRentalSelfService.tokenHash, createHash("sha256").update(token).digest("hex")),
        eq(customerRentalSelfService.preferredPaymentMethod, "twint"),
        inArray(customerRentalSelfService.status, ["active", "completed", "extension_processing"]),
        sql`${customerRentalSelfService.tokenExpiresAt} > NOW()`,
      ),
    });
    if (journey?.reservationId && journeyBelongsToStore(journey.storeId, await findStoreIdBySlug(storeSlug))) {
      return await getTwintRentalPayment({ ...journey, id: journey.reservationId, journeyId: journey.id }, true);
    }
  } catch (error) {
    log.error("invoicing", "TWINT payment link could not be prepared: " + String(error));
  }
  return { status: "unavailable" } as const;
}

export async function createStammkundenmieteExtension(storeSlug: string, token: string, endDateInput: string) {
  if (!/^[A-Za-z0-9_-]{40,100}$/.test(token)) return { error: "Ungültiger Link." };
  const storeId = await findStoreIdBySlug(storeSlug);
  return db.transaction(async (tx) => {
    const [parent] = await tx.select().from(customerRentalSelfService).where(and(eq(customerRentalSelfService.tokenHash, createHash("sha256").update(token).digest("hex")), eq(customerRentalSelfService.status, "active"), sql`${customerRentalSelfService.tokenExpiresAt} > NOW()`)).limit(1);
    if (!parent?.reservationId || !parent.endDate || !journeyBelongsToStore(parent.storeId, storeId)) {
      return { error: "Die Mietverlängerung ist aktuell nicht verfügbar." };
    }
    const family = await lockSelfServiceFamily(tx, parent);
    if (family?.current.status !== "active" || family.root.status !== "active") {
      return { error: "Die Mietverlängerung ist aktuell nicht verfügbar." };
    }
    const freshParent = await tx.query.customerRentalSelfService.findFirst({
      columns: { childTokenEncrypted: true, childTokenIv: true }, where: eq(customerRentalSelfService.id, parent.id),
    });
    const currentReservation = await tx.query.reservations.findFirst({
      columns: { status: true },
      where: and(eq(reservations.id, parent.reservationId), eq(reservations.storeId, parent.storeId)),
    });
    if (currentReservation?.status !== "ongoing") return { error: "Die Mietverlängerung ist aktuell nicht verfügbar." };
    if (freshParent?.childTokenEncrypted && freshParent.childTokenIv) {
      try {
        const existingToken = decryptCustomerDocument(freshParent.childTokenEncrypted, freshParent.childTokenIv).toString("utf8");
        const existingStore = await tx.query.stores.findFirst({ where: eq(stores.id, parent.storeId), columns: { slug: true } });
        if (existingStore) return { success: true as const, url: getStorefrontUrl(existingStore.slug, `/eigenstaendige-anmietung/${encodeURIComponent(existingToken)}`) };
      } catch { /* Invalid stored link: create a fresh token below. */ }
    }
    const endDate = new Date(endDateInput);
    if (!Number.isFinite(endDate.getTime()) || endDate <= parent.endDate) return { error: "Das neue Mietende muss nach dem aktuellen Mietende liegen." };
    const store = await tx.query.stores.findFirst({ where: eq(stores.id, parent.storeId), columns: { slug: true } });
    if (!store) return { error: "Ungültiger Link." };
    const newToken = createCustomerIntakeToken();
    const encryptedChildToken = encryptCustomerDocument(Buffer.from(newToken.token, "utf8"));
    const extensionPrice = parent.customPrice ? null : await getSelfServiceRegularPrice(parent.storeId, parent.productId, parent.endDate, endDate);
    await tx.insert(customerRentalSelfService).values({ id: randomUUID().replaceAll("-", "").slice(0, 21), storeId: parent.storeId, customerId: parent.customerId, productId: parent.productId, reservationId: null, parentId: parent.id, createdByUserId: parent.createdByUserId, tokenHash: newToken.hash, tokenEncrypted: encryptedChildToken.encrypted, tokenIv: encryptedChildToken.iv, tokenExpiresAt: selfServiceTokenExpiresAt(endDate), segmentKind: "extension", startDate: parent.endDate, endDate, lockedDates: true, pickupOdometerKm: parent.pickupOdometerKm, pickupOperatingHours: parent.pickupOperatingHours, pickupAddress: parent.pickupAddress, pickupLatitude: parent.pickupLatitude, pickupLongitude: parent.pickupLongitude, returnAddress: parent.returnAddress, returnLatitude: parent.returnLatitude, returnLongitude: parent.returnLongitude, preferredPaymentMethod: parent.preferredPaymentMethod, regularRentalPrice: extensionPrice?.toFixed(2) ?? null, agreedRentalPrice: extensionPrice?.toFixed(2) ?? null, priceRequiresConfirmation: parent.customPrice, dailyMileageAllowanceKm: parent.dailyMileageAllowanceKm, status: "awaiting_customer" });
    await tx.update(customerRentalSelfService).set({ childTokenEncrypted: encryptedChildToken.encrypted, childTokenIv: encryptedChildToken.iv, updatedAt: new Date() }).where(and(eq(customerRentalSelfService.id, parent.id), eq(customerRentalSelfService.status, "active")));
    return { success: true as const, url: getStorefrontUrl(store.slug, `/eigenstaendige-anmietung/${encodeURIComponent(newToken.token)}`) };
  }, { isolationLevel: "read committed" });
}

export async function submitStammkundenmieteReturn(storeSlug: string, token: string, input: { odometerKm?: number; operatingHours?: number; returnAddress: string; returnLatitude: number | null; returnLongitude: number | null; signature: string; damage: "none" | "documented"; damageDescription: string; photos: Evidence[] }) {
  const signatureMatch = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(input.signature ?? "");
  const signatureBytes = signatureMatch ? wellFormedPngDataUrlBytes(input.signature) : null;
  if (!/^[A-Za-z0-9_-]{40,100}$/.test(token) || !signatureBytes || signatureBytes.length < 100 || !signatureBytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) || input.signature.length > 1_000_000) return { error: "Bitte prüfen Sie den Kilometerstand und die Unterschrift." };
  const returnAddress = input.returnAddress?.trim();
  if (!returnAddress || returnAddress.length > 500) return { error: "Bitte geben Sie den tatsächlichen Rückgabeort an." };
  const returnLatitude = typeof input.returnLatitude === "number" && Number.isFinite(input.returnLatitude) && input.returnLatitude >= -90 && input.returnLatitude <= 90 ? input.returnLatitude : null;
  const returnLongitude = typeof input.returnLongitude === "number" && Number.isFinite(input.returnLongitude) && input.returnLongitude >= -180 && input.returnLongitude <= 180 ? input.returnLongitude : null;
  if (!Array.isArray(input.photos) || input.photos.length > 10) return { error: "Ungültige Rückgabefotos." };
  if (Buffer.byteLength(JSON.stringify(input.photos), "utf8") > 18_000_000) return { error: "Die Rückgabefotos sind zusammen zu gross. Bitte verwenden Sie andere Aufnahmen." };
  if (input.damage === "documented" && !input.damageDescription.trim()) return { error: "Bitte beschreiben Sie den Schaden." };
  const [journey] = await db.select().from(customerRentalSelfService).where(and(eq(customerRentalSelfService.tokenHash, createHash("sha256").update(token).digest("hex")), eq(customerRentalSelfService.status, "active"), sql`${customerRentalSelfService.tokenExpiresAt} > NOW()`)).limit(1);
  if (!journey?.reservationId || !journeyBelongsToStore(journey.storeId, await findStoreIdBySlug(storeSlug))) return { error: "Die Reservierung wurde nicht gefunden." };
  const completed = await db.transaction(async (tx) => {
    const family = await lockSelfServiceFamily(tx, journey);
    if (!family || family.current.status !== "active" || family.root.status !== "active") return { error: "Diese Anmietung kann nicht mehr zurückgegeben werden." };
    const { root } = family;
    const metered = root?.pickupOperatingHours != null;
    const accessory = !metered && root?.pickupOdometerKm == null && (await getRentalInspectionKind(journey.storeId, journey.productId, tx)) === "accessory";
    if (!validProtocolPhotos(input.photos, metered, true, accessory)) {
      return { error: metered ? "Bitte laden Sie ein gültiges Foto der Betriebsstundenanzeige hoch." : "Bitte laden Sie die fünf vorgeschriebenen Rückgabefotos hoch." };
    }
    const pickupHours = root?.pickupOperatingHours;
    const returnHours = input.operatingHours;
    if (metered && (pickupHours == null || !isOperatingHours(returnHours) || returnHours < Number(pickupHours))) {
      return { error: "Die Betriebsstunden bei Rückgabe müssen mindestens dem gespeicherten Abholstand entsprechen." };
    }
    const returnKm = input.odometerKm ?? -1;
    const pickupOdometerKm = root?.pickupOdometerKm;
    if (!metered && !accessory && (!Number.isInteger(returnKm) || pickupOdometerKm == null || returnKm < pickupOdometerKm)) return { error: "Der Rückgabekilometerstand muss mindestens dem Kilometerstand bei der ersten Abholung entsprechen." };
    const odometerValidation = metered || accessory ? null : await validateOdometerAgainstPreviousReturn({
      storeId: journey.storeId,
      productIds: [journey.productId],
      odometerKm: returnKm,
      excludeReservationId: journey.reservationId ?? undefined,
    }, tx);
    if (odometerValidation && !odometerValidation.valid) return { error: `Der Kilometerstand darf nicht niedriger als der zuletzt erfasste Rückgabestand von ${odometerValidation.previousReturnOdometerKm?.toLocaleString("de-CH")} km sein.` };
    const bookedIds = family.members.flatMap((row) => row.reservationId && row.status === "active" ? [row.reservationId] : []);
    if (!bookedIds.length) return { error: "Die Reservierung wurde nicht gefunden." };
    const familyReservations = await tx.select().from(reservations).where(and(
      eq(reservations.storeId, journey.storeId), eq(reservations.status, "ongoing"), inArray(reservations.id, bookedIds),
    )).orderBy(reservations.id).for("update");
    if (familyReservations.length !== bookedIds.length) return { error: "Eine Reservierung ist bereits abgeschlossen oder storniert." };
    const reservation = familyReservations.reduce((latest, row) => row.endDate > latest.endDate ? row : latest);
    const reservationIds = familyReservations.map((row) => row.id);
    const store = await tx.query.stores.findFirst({ columns: { settings: true }, where: eq(stores.id, journey.storeId) });
    const packed = encryptCustomerDocument(Buffer.from(JSON.stringify(input.photos), "utf8"));
    const returnedAt = new Date();
    const bookedAllowedKm = getIncludedRentalKilometres(familyReservations, store?.settings?.timezone ?? undefined);
    // elvis.17 (Regel 24.12.2026): echtes Rueckgabedatum gegen das gebuchte Ende des letzten
    // Abschnitts -- ueber 60 min Kulanz kostet jeder angefangene Tag den Tagestarif des
    // Fahrzeugs, die Freikilometer wachsen je Zusatztag um die Tagespauschale.
    const late = computeLateReturn({
      bookedEnd: reservation.endDate,
      actualReturn: returnedAt,
      items: await loadLateReturnItems(tx, [reservation.id]),
      dailyMileageAllowanceKm: reservation.dailyMileageAllowanceKm,
      timezone: store?.settings?.timezone ?? undefined,
    });
    const allowedKm = bookedAllowedKm === null ? null : bookedAllowedKm + late.extraAllowanceKm;
    const lateNote = late.amount > 0 ? formatLateReturnNote(late, "CHF") : null;
    const latePaymentId = lateNote ? randomUUID().replaceAll("-", "").slice(0, 21) : null;
    const drivenKm = metered || accessory ? 0 : returnKm - pickupOdometerKm!;
    const excessKm = allowedKm === null ? 0 : Math.max(0, drivenKm - allowedKm);
    const mileageAmount = Math.round(excessKm * Number(reservation.mileageRatePerKm) * 100) / 100;
    const paymentId = mileageAmount > 0 ? randomUUID().replaceAll("-", "").slice(0, 21) : null;
    await revokeUnbookedSelfServiceMembers(tx, journey.storeId, family.members.map((row) => row.id), returnedAt);
    await tx.update(customerRentalSelfService).set({ returnOperatingHours: metered ? returnHours!.toFixed(2) : null, returnOdometerKm: metered || accessory ? null : returnKm, returnAddress, returnLatitude: returnLatitude?.toFixed(7) ?? null, returnLongitude: returnLongitude?.toFixed(7) ?? null, returnSignature: input.signature, returnEvidenceEncrypted: packed.encrypted, returnEvidenceIv: packed.iv, returnDamageDescription: input.damage === "documented" ? input.damageDescription.trim() : null, returnDamageConfirmedAt: returnedAt, status: "completed", updatedAt: returnedAt }).where(inArray(customerRentalSelfService.id, family.members.filter((row) => row.reservationId && reservationIds.includes(row.reservationId)).map((row) => row.id)));
    await tx.update(reservations).set({ status: "completed", returnedAt, returnLocationId: null, returnLocationSnapshot: { type: "additional", name: "Rückgabeort", address: returnAddress, city: null, postalCode: null, country: "CH", latitude: returnLatitude, longitude: returnLongitude }, updatedAt: returnedAt }).where(inArray(reservations.id, reservationIds));
    await tx.insert(reservationActivity).values({ id: randomUUID().replaceAll("-", "").slice(0, 21), reservationId: reservation.id, activityType: "inspection_return_completed", description: "Kundenrückgabe über Selbstmiete", metadata: { source: "customer_self_service", pickupOdometerKm, odometerKm: input.odometerKm, drivenKm, allowedKm, excessKm, mileageAmount, reservationIds, lateReturn: { minutesLate: late.minutesLate, lateDays: late.lateDays, withinGrace: late.withinGrace, amount: late.amount.toFixed(2), extraAllowanceKm: late.extraAllowanceKm } } });
    if (latePaymentId && lateNote) {
      await tx.insert(payments).values({ id: latePaymentId, reservationId: reservation.id, amount: late.amount.toFixed(2), type: "adjustment", method: "other", status: "pending", currency: "CHF", notes: lateNote, createdAt: returnedAt, updatedAt: returnedAt });
      await tx.insert(reservationActivity).values({ id: randomUUID().replaceAll("-", "").slice(0, 21), reservationId: reservation.id, activityType: "payment_initiated", description: lateNote, metadata: { kind: "late_return_charge_created", source: "customer_self_service", amount: late.amount.toFixed(2), lateDays: late.lateDays, minutesLate: late.minutesLate, dayRates: late.dayRates, extraAllowanceKm: late.extraAllowanceKm } });
    }
    if (paymentId) {
      await tx.insert(payments).values({ id: paymentId, reservationId: reservation.id, amount: mileageAmount.toFixed(2), type: "adjustment", method: "other", status: "pending", currency: "CHF", notes: `Mehrkilometer: ${excessKm} km (gefahren ${drivenKm} km, frei ${allowedKm} km)`, createdAt: returnedAt, updatedAt: returnedAt });
    }
    const reportJourney = family.members.find((row) => row.reservationId === reservation.id);
    return { reservationId: reservation.id, reportJourneyId: reportJourney?.id ?? journey.id, paymentId, latePaymentId, excessKm, mileageAmount, lateDays: late.lateDays, lateAmount: late.amount };
  }, { isolationLevel: "read committed" });
  if ("error" in completed) return { error: completed.error };
  const { reservationId, reportJourneyId, paymentId, latePaymentId, excessKm, mileageAmount, lateDays, lateAmount } = completed;

  // The completed return and its charge remain available for staff even if PDF generation fails.
  // elvis.17: Mehrkilometer und Verspaetung auf einer Zusatzrechnung, die wie bisher an den Kunden geht.
  const primaryChargeId = paymentId ?? latePaymentId;
  if (primaryChargeId) {
    try {
      const invoice = await generateInvoiceForPayment(primaryChargeId, {
        allowPendingAdjustment: true,
        additionalPendingAdjustmentIds: paymentId && latePaymentId ? [latePaymentId] : [],
      });
      if (invoice.status === "skipped" && invoice.reason !== "already_invoiced") {
        console.warn("Self-service return invoice not generated", { paymentId: primaryChargeId, reason: invoice.reason });
      }
      // Elvis (elvis.7): die neu erzeugte Mehrkilometer-Rechnung geht gleich an den Kunden.
      await sendMileageInvoiceEmail({ generation: invoice, paymentId: primaryChargeId });
    } catch {
      console.warn("Self-service return invoice generation failed", { paymentId: primaryChargeId });
    }
  }

  try {
    await generateContract({ reservationId });
    const copy = await generateContract({ reservationId, returnCopy: true });
    if (copy) await db.update(customerRentalSelfService)
      .set({ returnProtocolPdf: copy.fileUrl, returnProtocolFilename: copy.fileName })
      .where(and(eq(customerRentalSelfService.id, reportJourneyId), eq(customerRentalSelfService.storeId, journey.storeId)));
  } catch {
    console.warn("Self-service return protocol generation failed", { reservationId: reservationId });
  }
  return { success: true as const, excessKm, mileageAmount, lateDays, lateAmount };
}
