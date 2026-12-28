"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";

import { acceptReservationContract } from "@louez/api/services";

import { and, eq, inArray, isNull } from "drizzle-orm";
import { nanoid } from "nanoid";
import { FilesError } from "files-sdk";

import { db, isTestReservation, markReservation, shareStoreRow, type Transaction } from "@louez/db";
import {
  categories,
  customers,
  inspectionItems,
  inspectionPhotos,
  inspections,
  marketplaceLicenseUploads,
  payments,
  productUnits,
  products,
  reservationActivity,
  reservationItemUnits,
  reservationItems,
  reservations,
  stores,
} from "@louez/db";
import {
  type CompleteInspectionInput,
  type CreateInspectionInput,
  type SignInspectionInput,
  completeInspectionSchema,
  createInspectionSchema,
  signInspectionSchema,
} from "@louez/validations";

import { log } from "@/lib/evlog";
import { generateContract } from "@/lib/pdf/generate";
import { sendMileageInvoiceEmail } from "@/lib/invoicing/mileage-invoice-email";
import { generateInvoiceForPayment } from "@/lib/invoicing/service";
import { isInspectionResumable } from "@/lib/reservations/inspection-draft";
import { checkDepositWaiver, WAIVED_DEPOSIT_STATUS } from "@/lib/reservations/deposit-waiver";
import {
  type DepartureLicenseEvidence,
  getMissingVehiclePhotoLabels,
  hasDriverLicensePhoto,
  hasOperatingHoursPhoto,
  isOperatingHours,
  isRippaAccessory,
  isVisualDamageEvidence,
  REQUIRED_INSPECTION_PHOTO_LABELS,
  resolveDepartureLicenseEvidence,
  usesOperatingHours,
} from "@/lib/reservations/inspection-evidence";
import { getIncludedRentalKilometres, requiresOdometerForCategory } from "@/lib/reservations/mileage";
import {
  computeLateReturn,
  formatLateReturnNote,
  type LateReturnResult,
} from "@/lib/reservations/late-return";
import { loadLateReturnItems } from "@/lib/reservations/late-return.server";
import { validateOdometerAgainstPreviousReturn } from "@/lib/reservations/odometer";
import { checkReturnOdometer } from "@/lib/reservations/odometer-rules";
import { getCurrentStore, getCurrentUserId } from "@/lib/store-context";
import { getImageFiles } from "@/lib/storage/files";
import { deleteImageUnlessReferenced, type ImageFolder } from "@/lib/uploads/image-references";
import { captureReservationActionSucceeded } from "@/lib/product-analytics/analytics";
import { reservationAnalyticsActions } from "@/lib/product-analytics/analytics-events";
import { captureTestInspection } from "@/lib/test-reservations/lifecycle";

export interface RepairDowntimeSuggestion {
  units: Array<{
    id: string;
    identifier: string;
    productName: string;
    productId: string;
  }>;
}

/**
 * Locks the reservation's row in the write's transaction, before any of its
 * rows (the lock order: reservations, then their rows). False when it is gone:
 * a test reservation's purge (packages/api services/test-reservations.ts)
 * may delete it between the checks above and this write, which then writes
 * nothing rather than leave rows of a reservation that no longer exists.
 */
/**
 * Elvis (elvis.4): traegt die Buchung ein Fahrzeug mit Tacho (Personenwagen,
 * Bus, Transporter)? Dann gehoert in jedes Protokoll ein Kilometerstand.
 * Dieselbe Regel liest der Assistent (inspection/[type]/page.tsx).
 */
async function reservationRequiresOdometer(reservationId: string): Promise<boolean> {
  const mileageCategories = await db
    .select({ categoryName: categories.name })
    .from(reservationItems)
    .innerJoin(products, eq(products.id, reservationItems.productId))
    .leftJoin(categories, eq(categories.id, products.categoryId))
    .where(eq(reservationItems.reservationId, reservationId));
  return mileageCategories.some(({ categoryName }) => requiresOdometerForCategory(categoryName));
}

async function lockStoreReservation(
  tx: Transaction,
  storeId: string,
  reservationId: string,
): Promise<boolean> {
  const [row] = await tx
    .select({ id: reservations.id })
    .from(reservations)
    .where(and(eq(reservations.id, reservationId), eq(reservations.storeId, storeId)))
    .for("update");
  return row !== undefined;
}

// ============================================================================
// Create Inspection
// ============================================================================

export async function createInspection(data: CreateInspectionInput): Promise<{
  inspectionId?: string;
  error?: string;
}> {
  const store = await getCurrentStore();
  if (!store) {
    return { error: "errors.unauthorized" };
  }
  // Der Verlauf soll den Handelnden nennen, nicht den Eigentuemer des Betriebs
  // (elvis 6227b570b): handelnderId ist stores.user_id. null ist zulaessig:
  // reservation_activity.user_id und inspections.performed_by_id sind nullable.
  const handelnderId = await getCurrentUserId();

  const validated = createInspectionSchema.safeParse(data);
  if (!validated.success) {
    return { error: "errors.invalidData" };
  }

  const { reservationId, type, templateId, notes, items } = validated.data;

  // Verify reservation belongs to store
  const [reservation] = await db
    .select({ id: reservations.id, customerId: reservations.customerId })
    .from(reservations)
    .where(and(eq(reservations.id, reservationId), eq(reservations.storeId, store.id)))
    .limit(1);

  if (!reservation) {
    return { error: "errors.reservationNotFound" };
  }

  // Ein liegengebliebener Entwurf wird wiederverwendet (elvis inspection-draft):
  // ein gescheiterter Versuch darf den naechsten nicht sperren. Fertige
  // Protokolle bleiben gesperrt.
  const [existing] = await db
    .select({ id: inspections.id, status: inspections.status })
    .from(inspections)
    .where(
      and(
        eq(inspections.reservationId, reservationId),
        eq(inspections.storeId, store.id),
        eq(inspections.type, type),
      ),
    )
    .limit(1);

  if (existing && !isInspectionResumable(existing.status)) {
    return { error: "errors.inspectionAlreadyExists" };
  }

  const inspectionId = existing?.id ?? nanoid();
  const existingItemIds = existing
    ? (
        await db
          .select({ id: inspectionItems.id })
          .from(inspectionItems)
          .where(eq(inspectionItems.inspectionId, inspectionId))
      ).map(({ id }) => id)
    : [];
  const existingPhotos = existingItemIds.length
    ? await db
        .select({ photoKey: inspectionPhotos.photoKey, thumbnailKey: inspectionPhotos.thumbnailKey })
        .from(inspectionPhotos)
        .where(inArray(inspectionPhotos.inspectionItemId, existingItemIds))
    : [];
  const now = new Date();
  const inspectionItemRows: Array<typeof inspectionItems.$inferInsert> = [];
  const inspectionPhotoRows: Array<typeof inspectionPhotos.$inferInsert> = [];

  // Validate and prepare inspection items before writing the inspection.
  for (const item of items) {
    const itemId = nanoid();

    // Fetch product info for snapshot
    const [reservationItemData] = await db
      .select({
        productName: products.name,
        categoryName: categories.name,
        quantity: reservationItems.quantity,
      })
      .from(reservationItems)
      .innerJoin(products, eq(products.id, reservationItems.productId))
      .leftJoin(categories, eq(categories.id, products.categoryId))
      .where(
        and(
          eq(reservationItems.id, item.reservationItemId),
          eq(reservationItems.reservationId, reservationId),
        ),
      )
      .limit(1);

    if (!reservationItemData) {
      return { error: "errors.invalidData" };
    }

    let unitIdentifier: string | null = null;

    if (item.productUnitId) {
      const [assignedUnit] = await db
        .select({
          identifier: productUnits.identifier,
        })
        .from(reservationItemUnits)
        .innerJoin(productUnits, eq(productUnits.id, reservationItemUnits.productUnitId))
        .where(
          and(
            eq(reservationItemUnits.reservationItemId, item.reservationItemId),
            eq(reservationItemUnits.productUnitId, item.productUnitId),
          ),
        )
        .limit(1);

      if (!assignedUnit) {
        return { error: "errors.invalidData" };
      }

      unitIdentifier = assignedUnit.identifier;
    }

    // Betriebsstunden (elvis.13, Bagger): Pflichtwert je Geraet mit Foto der
    // Betriebsstundenanzeige; bei der Rueckgabe nie unter dem Abholwert.
    const isExcavator = usesOperatingHours(reservationItemData.categoryName);
    let operatingHours: string | null = null;
    if (isExcavator) {
      if (
        (!item.productUnitId && reservationItemData.quantity > 1) ||
        !isOperatingHours(item.operatingHours) ||
        !hasOperatingHoursPhoto(item.photos)
      ) {
        return { error: "errors.invalidData" };
      }

      if (type === "return") {
        const [pickup] = await db
          .select({ operatingHours: inspectionItems.operatingHours })
          .from(inspectionItems)
          .innerJoin(inspections, eq(inspectionItems.inspectionId, inspections.id))
          .where(
            and(
              eq(inspections.reservationId, reservationId),
              eq(inspections.storeId, store.id),
              eq(inspections.type, "departure"),
              inArray(inspections.status, ["completed", "signed"]),
              eq(inspectionItems.reservationItemId, item.reservationItemId),
              item.productUnitId
                ? eq(inspectionItems.productUnitId, item.productUnitId)
                : isNull(inspectionItems.productUnitId),
            ),
          )
          .limit(1);
        if (pickup?.operatingHours != null && item.operatingHours < Number(pickup.operatingHours)) {
          return { error: "errors.invalidData" };
        }
      }
      operatingHours = item.operatingHours.toFixed(2);
    }

    inspectionItemRows.push({
      id: itemId,
      inspectionId,
      reservationItemId: item.reservationItemId,
      productUnitId: item.productUnitId || null,
      productSnapshot: {
        name: reservationItemData.productName,
        ...(unitIdentifier ? { unitIdentifier } : {}),
      },
      operatingHours,
      overallCondition: item.overallCondition,
      notes: item.notes || null,
      createdAt: now,
    });
    // Pflichtbelege wie elvis.13 (inspection-evidence): ein Schaden nur mit
    // Bild- oder Videobeleg, und je Fahrzeug die fuenf beschrifteten Ansichten.
    // Bagger (Betriebsstunden, oben) und RIPPA-Zubehoer sind ausgenommen.
    const isAccessory = isRippaAccessory(reservationItemData.categoryName);
    if (
      !isAccessory &&
      item.overallCondition === "damaged" &&
      !item.photos.some((photo) => isVisualDamageEvidence(photo.key))
    ) {
      return { error: "errors.invalidData" };
    }
    if (!isExcavator && !isAccessory && getMissingVehiclePhotoLabels(item.photos).length > 0) {
      return { error: "errors.invalidData" };
    }

    for (const [displayOrder, photo] of item.photos.entries()) {
      // A bare file name (inspectionPhotoSchema) can only point into the
      // store's own folder. The URL comes from the key, never from the
      // browser: "/files/…" or the bucket's, whatever the storage mode.
      const photoKey = `${store.id}/inspections/${photo.key}`;
      inspectionPhotoRows.push({
        id: nanoid(),
        inspectionItemId: itemId,
        photoKey,
        photoUrl: await getImageFiles().url(photoKey),
        caption: photo.caption || null,
        displayOrder,
        createdAt: now,
      });
    }
  }

  const written = await db.transaction(async (tx) => {
    // The store's row for share first (an image delete holds it while it
    // checks the photos records use), then the reservation.
    await shareStoreRow(tx, store.id);
    if (!(await lockStoreReservation(tx, store.id, reservationId))) return false;
    if (existing) {
      // Nur ein Entwurf darf ersetzt werden; steht er beim Schreiben nicht mehr
      // auf "draft" (parallel abgeschlossen), bricht der Versuch ab.
      const [still] = await tx
        .select({ status: inspections.status })
        .from(inspections)
        .where(and(eq(inspections.id, inspectionId), eq(inspections.storeId, store.id)))
        .limit(1)
        .for("update");
      if (!still || !isInspectionResumable(still.status)) return "finished" as const;
      if (existingItemIds.length) {
        await tx
          .delete(inspectionPhotos)
          .where(inArray(inspectionPhotos.inspectionItemId, existingItemIds));
        await tx.delete(inspectionItems).where(eq(inspectionItems.inspectionId, inspectionId));
      }
      await tx
        .update(inspections)
        .set({
          status: "draft",
          templateId: templateId || null,
          notes: notes || null,
          performedById: handelnderId,
          performedAt: now,
          hasDamage: false,
          customerSignature: null,
          signedAt: null,
        })
        .where(eq(inspections.id, inspectionId));
    } else {
      await tx.insert(inspections).values({
        id: inspectionId,
        storeId: store.id,
        reservationId,
        type,
        status: "draft",
        templateId: templateId || null,
        notes: notes || null,
        performedById: handelnderId,
        performedAt: now,
        hasDamage: false,
      });
    }

    await tx.insert(inspectionItems).values(inspectionItemRows);

    if (inspectionPhotoRows.length > 0) {
      await tx.insert(inspectionPhotos).values(inspectionPhotoRows);
    }

    if (!existing) {
      await tx.insert(reservationActivity).values({
        reservationId,
        activityType:
          type === "departure" ? "inspection_departure_started" : "inspection_return_started",
        userId: handelnderId,
      });
    }
    return true;
  });
  if (written === "finished") {
    return { error: "errors.inspectionAlreadyExists" };
  }
  if (!written) {
    return { error: "errors.reservationNotFound" };
  }

  // Dateien des ersetzten Entwurfs nach dem Commit entfernen -- aber nur, was
  // keine Zeile mehr nutzt: ein wiederaufgenommener Entwurf reicht seine Fotos
  // erneut ein (elvis.13 loeschte sie hier trotzdem; deleteImageUnlessReferenced
  // laesst sie stehen).
  const replacedKeys = [
    ...new Set(
      existingPhotos.flatMap(({ photoKey, thumbnailKey }) =>
        [photoKey, thumbnailKey].filter((value): value is string => Boolean(value)),
      ),
    ),
  ];
  const draftFolder: ImageFolder = { kind: "inspection", storeId: store.id };
  for (const key of replacedKeys) {
    try {
      await deleteImageUnlessReferenced(key, draftFolder, () => getImageFiles().delete(key));
    } catch (error) {
      if (!(error instanceof FilesError && error.code === "NotFound")) {
        log.warn({
          inspectionPhoto: { event: "draft_file_delete_failed" },
          error: { name: error instanceof Error ? error.name : "UnknownError" },
        });
      }
    }
  }

  revalidatePath(`/dashboard/reservations/${reservationId}`);

  await captureReservationActionSucceeded({
    distinctId: handelnderId,
    storeId: store.id,
    reservationId,
    action:
      type === "departure"
        ? reservationAnalyticsActions.startDepartureInspection
        : reservationAnalyticsActions.startReturnInspection,
    properties: {
      item_count: inspectionItemRows.length,
      photo_count: inspectionPhotoRows.length,
    },
  });
  await captureTestInspection({ storeId: store.id, reservationId, type, step: "created" });

  return { inspectionId };
}

// ============================================================================
// Complete Inspection
// ============================================================================

export async function completeInspection(
  inspectionId: string,
  data: CompleteInspectionInput,
): Promise<{
  success?: boolean;
  repairDowntimeSuggestion?: RepairDowntimeSuggestion;
  error?: string;
}> {
  const store = await getCurrentStore();
  if (!store) {
    return { error: "errors.unauthorized" };
  }
  // Der Verlauf soll den Handelnden nennen, nicht den Eigentuemer des Betriebs
  // (elvis 6227b570b): handelnderId ist stores.user_id. null ist zulaessig:
  // reservation_activity.user_id und inspections.performed_by_id sind nullable.
  const handelnderId = await getCurrentUserId();

  const validated = completeInspectionSchema.safeParse(data);
  if (!validated.success) {
    return { error: "errors.invalidData" };
  }

  const {
    notes,
    hasDamage,
    damageDescription,
    estimatedDamageCost,
    odometerKm,
    licenseCheckedOnline,
    waiveDeposit,
    actualReturnAt,
  } = validated.data;
  // Welcher Nachweis die Abholung getragen hat (elvis.13). Wandert in den
  // Verlauf, damit nachvollziehbar ist, ob fotografiert oder online kontrolliert wurde.
  let licenseEvidence: DepartureLicenseEvidence | null = null;

  // Get inspection and verify access
  const [inspection] = await db
    .select({
      id: inspections.id,
      reservationId: inspections.reservationId,
      type: inspections.type,
      status: inspections.status,
    })
    .from(inspections)
    .where(and(eq(inspections.id, inspectionId), eq(inspections.storeId, store.id)))
    .limit(1);

  if (!inspection) {
    return { error: "errors.inspectionNotFound" };
  }

  // Kilometerstand (elvis.13, elvis.4: auch Bus): Pflicht bei Fahrzeugen mit
  // Tacho, nie unter der letzten Rueckgabe desselben Fahrzeugs und bei der
  // Rueckgabe nie unter dem eigenen Abholstand. Serverseitig, nicht nur im Browser.
  const requiresOdometer = await reservationRequiresOdometer(inspection.reservationId);
  if (requiresOdometer && (odometerKm == null || !Number.isInteger(odometerKm) || odometerKm < 0)) {
    return { error: "errors.odometerRequired" };
  }
  const inspectionOdometerKm = requiresOdometer ? (odometerKm ?? null) : null;

  if (inspectionOdometerKm !== null) {
    const productRows = await db
      .select({ productId: reservationItems.productId })
      .from(reservationItems)
      .where(eq(reservationItems.reservationId, inspection.reservationId));
    const odometerValidation = await validateOdometerAgainstPreviousReturn({
      storeId: store.id,
      productIds: [...new Set(productRows.flatMap(({ productId }) => (productId ? [productId] : [])))],
      odometerKm: inspectionOdometerKm,
      excludeReservationId: inspection.reservationId,
    });
    if (!odometerValidation.valid) {
      return { error: "errors.odometerBelowPreviousReturn" };
    }

    if (inspection.type === "return") {
      const [ownDeparture] = await db
        .select({ odometerKm: inspections.odometerKm })
        .from(inspections)
        .where(
          and(
            eq(inspections.reservationId, inspection.reservationId),
            eq(inspections.type, "departure"),
          ),
        )
        .limit(1);
      const returnCheck = checkReturnOdometer({
        returnOdometerKm: inspectionOdometerKm,
        departureOdometerKm: ownDeparture?.odometerKm ?? null,
      });
      if (!returnCheck.valid) {
        return { error: "errors.odometerBelowDeparture" };
      }
    }
  }

  if (inspection.status !== "draft") {
    return { error: "errors.inspectionAlreadyCompleted" };
  }

  // Die fuenf beschrifteten Fahrzeugansichten muessen als Bild im Protokoll
  // liegen (elvis.13 pickupEvidenceRequired; ein Video ergaenzt, ersetzt nicht).
  // Abweichung: elvis.13 verlangt sie hier auch, wenn die Buchung nur Bagger
  // oder RIPPA-Zubehoer hat, die createInspection davon ausnimmt -- solch ein
  // Protokoll liess sich dort nie abschliessen. v3 verlangt sie, sobald eine
  // Position sie verlangt.
  {
    const lineCategories = await db
      .select({ categoryName: categories.name })
      .from(reservationItems)
      .innerJoin(products, eq(products.id, reservationItems.productId))
      .leftJoin(categories, eq(categories.id, products.categoryId))
      .where(eq(reservationItems.reservationId, inspection.reservationId));
    const needsViews = lineCategories.some(
      ({ categoryName }) => !usesOperatingHours(categoryName) && !isRippaAccessory(categoryName),
    );
    if (needsViews) {
      const evidence = await db
        .select({ key: inspectionPhotos.photoKey, caption: inspectionPhotos.caption })
        .from(inspectionPhotos)
        .innerJoin(inspectionItems, eq(inspectionItems.id, inspectionPhotos.inspectionItemId))
        .where(eq(inspectionItems.inspectionId, inspectionId));
      const imageCaptions = new Set(
        evidence
          .filter(({ key }) => /\.(jpe?g|png|gif|webp)$/i.test(key))
          .map(({ caption }) => caption),
      );
      if (REQUIRED_INSPECTION_PHOTO_LABELS.some((view) => !imageCaptions.has(view))) {
        return { error: "errors.pickupEvidenceRequired" };
      }
    }

    // Fuehrerausweis spaetestens bei der Abholung (elvis.13) -- fuer JEDE
    // Abholung. Anerkannt wird ein Foto «Führerausweis» im Protokoll oder ein
    // vorhandener Online-Upload zu dieser Reservierung, den der Mitarbeiter
    // ausdruecklich als kontrolliert bestaetigt. Das Haekchen allein traegt nicht.
    if (inspection.type === "departure") {
      const evidence = await db
        .select({ key: inspectionPhotos.photoKey, caption: inspectionPhotos.caption })
        .from(inspectionPhotos)
        .innerJoin(inspectionItems, eq(inspectionItems.id, inspectionPhotos.inspectionItemId))
        .where(eq(inspectionItems.inspectionId, inspectionId));
      const hasPhoto = hasDriverLicensePhoto(evidence);
      const confirmedOnline = licenseCheckedOnline === true;
      let onlineUploadExists = false;
      if (!hasPhoto && confirmedOnline) {
        const [onlineUpload] = await db
          .select({ id: marketplaceLicenseUploads.id })
          .from(marketplaceLicenseUploads)
          .where(
            and(
              eq(marketplaceLicenseUploads.storeId, store.id),
              eq(marketplaceLicenseUploads.reservationId, inspection.reservationId),
            ),
          )
          .limit(1);
        onlineUploadExists = Boolean(onlineUpload);
      }
      licenseEvidence = resolveDepartureLicenseEvidence({
        hasPhoto,
        confirmedOnline,
        onlineUploadExists,
      });
      if (licenseEvidence === null) {
        return { error: "errors.licenseEvidenceRequired" };
      }
    }
  }

  // Kaution bei der Abholung abwaehlen (elvis.13 deposit-waiver): nur eigene
  // Buchung, nur solange kein Geld liegt; Abweisung mit Begruendung statt
  // stillem Abschluss ohne Abwahl.
  let depositWaiver: { previousAmount: string; previousStatus: string | null } | null = null;
  if (inspection.type === "departure" && waiveDeposit === true) {
    const [rentalDeposit] = await db
      .select({
        source: reservations.source,
        depositAmount: reservations.depositAmount,
        depositStatus: reservations.depositStatus,
      })
      .from(reservations)
      .where(and(eq(reservations.id, inspection.reservationId), eq(reservations.storeId, store.id)))
      .limit(1);
    if (!rentalDeposit) {
      return { error: "errors.reservationNotFound" };
    }
    const [collectedDeposit] = await db
      .select({ id: payments.id })
      .from(payments)
      .where(
        and(
          eq(payments.reservationId, inspection.reservationId),
          eq(payments.type, "deposit"),
          eq(payments.status, "completed"),
        ),
      )
      .limit(1);
    const verdict = checkDepositWaiver({
      source: rentalDeposit.source,
      depositAmount: Number(rentalDeposit.depositAmount),
      depositStatus: rentalDeposit.depositStatus,
      hasCompletedDepositPayment: Boolean(collectedDeposit),
    });
    if (verdict.allowed) {
      depositWaiver = {
        previousAmount: rentalDeposit.depositAmount,
        previousStatus: rentalDeposit.depositStatus,
      };
    } else if (verdict.reason === "not_manual_booking") {
      return { error: "errors.depositWaiverNotManual" };
    } else if (verdict.reason === "deposit_already_handled") {
      return { error: "errors.depositWaiverAlreadyHandled" };
    }
    // "no_deposit_to_waive": nichts abzuwaehlen, Abholung laeuft normal weiter.
  }

  const now = new Date();

  // Mehrkilometer (elvis.13): gefahrene km ueber den Inklusiv-km der Buchung,
  // zum Satz der Buchung, als offene Anpassungszahlung. Den Beleg dazu erzeugt
  // generateInvoiceForPayment mit allowPendingAdjustment nach dem Commit.
  let mileageResult: {
    excessKm: number;
    chargeAmount: number;
    currency: string;
    allowanceNote?: string;
  } | null = null;
  let mileagePaymentId: string | null = null;
  // Elvis (elvis.17, Regel 24.12.2026): es zaehlt das echte Rueckgabedatum -- der Abschluss
  // dieses Protokolls. Ueber 60 Minuten Kulanz kostet jeder angefangene Tag den Tagestarif
  // (lib/reservations/late-return), als eigene offene Nachbelastung; die Freikilometer wachsen
  // je Zusatztag um die Tagespauschale. Frueher zurueck aendert nichts.
  let lateResult: LateReturnResult | null = null;
  let latePaymentId: string | null = null;
  let lateNote: string | null = null;
  let lateCurrency = "CHF";
  let lateActualReturn: Date | null = null;
  if (inspection.type === "return") {
    const [rental] = await db
      .select({
        startDate: reservations.startDate,
        pickedUpAt: reservations.pickedUpAt,
        endDate: reservations.endDate,
        dailyAllowanceKm: reservations.dailyMileageAllowanceKm,
        settings: stores.settings,
      })
      .from(reservations)
      .innerJoin(stores, eq(stores.id, reservations.storeId))
      .where(and(eq(reservations.id, inspection.reservationId), eq(reservations.storeId, store.id)))
      .limit(1);
    if (rental) {
      // Eine angegebene Rueckgabezeit gilt nur zwischen Abholung und jetzt (5 min Uhrenspiel).
      let actualReturn = now;
      if (actualReturnAt) {
        const angegeben = new Date(actualReturnAt);
        const frueheste = rental.pickedUpAt ?? rental.startDate;
        if (
          !Number.isFinite(angegeben.getTime()) ||
          angegeben.getTime() > now.getTime() + 5 * 60 * 1000 ||
          angegeben.getTime() < frueheste.getTime()
        ) {
          return { error: "errors.invalidData" };
        }
        actualReturn = angegeben.getTime() > now.getTime() ? now : angegeben;
      }
      lateActualReturn = actualReturn;
      lateCurrency = rental.settings?.currency || "CHF";
      lateResult = computeLateReturn({
        bookedEnd: rental.endDate,
        actualReturn,
        items: await loadLateReturnItems(db, [inspection.reservationId]),
        dailyMileageAllowanceKm: rental.dailyAllowanceKm,
        timezone: rental.settings?.timezone ?? undefined,
      });
      if (lateResult.amount > 0) {
        latePaymentId = nanoid();
        lateNote = formatLateReturnNote(lateResult, lateCurrency);
      }
    }
  }
  if (inspection.type === "return" && inspectionOdometerKm !== null) {
    const [rental] = await db
      .select({
        startDate: reservations.startDate,
        endDate: reservations.endDate,
        dailyAllowanceKm: reservations.dailyMileageAllowanceKm,
        mileageRate: reservations.mileageRatePerKm,
        settings: stores.settings,
      })
      .from(reservations)
      .innerJoin(stores, eq(stores.id, reservations.storeId))
      .where(and(eq(reservations.id, inspection.reservationId), eq(reservations.storeId, store.id)))
      .limit(1);
    const [departure] = await db
      .select({ odometerKm: inspections.odometerKm })
      .from(inspections)
      .where(
        and(eq(inspections.reservationId, inspection.reservationId), eq(inspections.type, "departure")),
      )
      .limit(1);
    if (rental && departure?.odometerKm != null) {
      // Schutz fuer Altdaten (Rueckgabe unter Abholstand wird oben abgewiesen).
      const drivenKm = Math.max(0, inspectionOdometerKm - departure.odometerKm);
      const allowedKm = getIncludedRentalKilometres(
        [
          {
            startDate: rental.startDate,
            endDate: rental.endDate,
            dailyMileageAllowanceKm: rental.dailyAllowanceKm,
            mileageRatePerKm: rental.mileageRate,
          },
        ],
        rental.settings?.timezone ?? undefined,
      );
      const extraKm = lateResult?.extraAllowanceKm ?? 0;
      const excessKm = allowedKm === null ? 0 : Math.max(0, drivenKm - (allowedKm + extraKm));
      const chargeAmount = Math.round(excessKm * Number(rental.mileageRate) * 100) / 100;
      mileageResult = {
        excessKm,
        chargeAmount,
        currency: rental.settings?.currency || "CHF",
        ...(allowedKm !== null && extraKm > 0
          ? { allowanceNote: ` (Freikilometer inkl. ${lateResult!.lateDays === 1 ? "1 Zusatztag" : `${lateResult!.lateDays} Zusatztage`}: ${(allowedKm + extraKm).toLocaleString("de-CH")} km)` }
          : {}),
      };
      if (chargeAmount > 0) mileagePaymentId = nanoid();
    }
  }

  const written = await db.transaction(async (tx) => {
    if (!(await lockStoreReservation(tx, store.id, inspection.reservationId))) return false;
    await tx
      .update(inspections)
      .set({
        status: "completed",
        notes: notes || null,
        hasDamage,
        damageDescription: damageDescription || null,
        estimatedDamageCost: estimatedDamageCost?.toString() || null,
        odometerKm: inspectionOdometerKm,
        excessKm: mileageResult?.excessKm ?? null,
        mileageChargeAmount: mileageResult ? mileageResult.chargeAmount.toFixed(2) : null,
        updatedAt: now,
      })
      .where(eq(inspections.id, inspectionId));

    if (mileagePaymentId && mileageResult) {
      await tx.insert(payments).values({
        id: mileagePaymentId,
        reservationId: inspection.reservationId,
        amount: mileageResult.chargeAmount.toFixed(2),
        type: "adjustment",
        method: "other",
        status: "pending",
        currency: mileageResult.currency,
        notes: "Mehrkilometer: " + mileageResult.excessKm + " km" + (mileageResult.allowanceNote ?? ""),
        createdAt: now,
        updatedAt: now,
      });
      // Abrechnungs-Schnappschuss der Buchung liest payments ([DL-13]).
      await markReservation(tx, { id: inspection.reservationId, storeId: store.id });
      await tx.insert(reservationActivity).values({
        reservationId: inspection.reservationId,
        activityType: "payment_initiated",
        userId: handelnderId,
        metadata: {
          kind: "mileage_charge_created",
          amount: mileageResult.chargeAmount.toFixed(2),
          excessKm: mileageResult.excessKm,
        },
      });
    }

    if (latePaymentId && lateResult && lateNote) {
      await tx.insert(payments).values({
        id: latePaymentId,
        reservationId: inspection.reservationId,
        amount: lateResult.amount.toFixed(2),
        type: "adjustment",
        method: "other",
        status: "pending",
        currency: lateCurrency,
        notes: lateNote,
        createdAt: now,
        updatedAt: now,
      });
      await markReservation(tx, { id: inspection.reservationId, storeId: store.id });
      await tx.insert(reservationActivity).values({
        reservationId: inspection.reservationId,
        activityType: "payment_initiated",
        userId: handelnderId,
        description: lateNote,
        metadata: {
          kind: "late_return_charge_created",
          amount: lateResult.amount.toFixed(2),
          lateDays: lateResult.lateDays,
          minutesLate: lateResult.minutesLate,
          dayRates: lateResult.dayRates,
          extraAllowanceKm: lateResult.extraAllowanceKm,
          actualReturnAt: lateActualReturn?.toISOString() ?? null,
        },
      });
    }

    await tx.insert(reservationActivity).values({
      reservationId: inspection.reservationId,
      activityType:
        inspection.type === "departure"
          ? "inspection_departure_completed"
          : "inspection_return_completed",
      userId: handelnderId,
      ...(licenseEvidence
        ? { metadata: { licenseEvidence } }
        : lateResult
          ? {
              metadata: {
                lateReturn: {
                  minutesLate: lateResult.minutesLate,
                  lateDays: lateResult.lateDays,
                  withinGrace: lateResult.withinGrace,
                  amount: lateResult.amount.toFixed(2),
                  actualReturnAt: lateActualReturn?.toISOString() ?? null,
                },
              },
            }
          : {}),
    });

    if (depositWaiver) {
      await tx
        .update(reservations)
        .set({
          depositAmount: "0.00",
          depositStatus: WAIVED_DEPOSIT_STATUS,
          updatedAt: now,
        })
        .where(eq(reservations.id, inspection.reservationId));
      // Kaution gehoert zum Abrechnungs-Schnappschuss der Buchung ([DL-13]).
      await markReservation(tx, { id: inspection.reservationId, storeId: store.id });
      await tx.insert(reservationActivity).values({
        reservationId: inspection.reservationId,
        activityType: "modified",
        userId: handelnderId,
        description: "Kaution bei der Abholung abgewählt",
        metadata: {
          kind: "deposit_waived",
          previousDepositAmount: depositWaiver.previousAmount,
          previousDepositStatus: depositWaiver.previousStatus,
          newDepositAmount: "0.00",
          inspectionId,
        },
      });
    }

    if (hasDamage) {
      await tx.insert(reservationActivity).values({
        reservationId: inspection.reservationId,
        activityType: "inspection_damage_detected",
        userId: handelnderId,
        metadata: {
          inspectionId,
          description: damageDescription,
          estimatedCost: estimatedDamageCost,
        },
      });
    }
    return true;
  });
  if (!written) {
    return { error: "errors.inspectionNotFound" };
  }

  // Elvis (mehrkilometer, wie elvis.13): die offene Mehrkilometer-Nachbelastung bekommt ihren
  // Beleg sofort (mit QR-Zahlteil); ein Fehler hier haelt die Rueckgabe nicht auf.
  // elvis.7: die neu erzeugte Rechnung geht gleich per Mail an den Kunden (nie doppelt).
  // elvis.17: Verspaetung und Mehrkilometer stehen auf EINER Zusatzrechnung (zwei Zeilen, ein
  // QR-Zahlteil ueber den Gesamtbetrag), die wie bisher gleich an den Kunden geht.
  const chargePaymentIds = [mileagePaymentId, latePaymentId].filter((id): id is string => Boolean(id));
  if (chargePaymentIds.length > 0) {
    const [primaryPaymentId, ...additionalPaymentIds] = chargePaymentIds as [string, ...string[]];
    try {
      const generation = await generateInvoiceForPayment(primaryPaymentId, {
        allowPendingAdjustment: true,
        additionalPendingAdjustmentIds: additionalPaymentIds,
      });
      await sendMileageInvoiceEmail({ generation, paymentId: primaryPaymentId });
    } catch (error) {
      log.error(
        "invoicing",
        `mileage invoice failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  let repairDowntimeSuggestion: RepairDowntimeSuggestion | undefined;

  // A test inspection never takes a real unit out of service (lib/test-reservations).
  if (inspection.type === "return" && !(await isTestReservation(db, inspection.reservationId))) {
    const damagedUnits = await db
      .select({
        id: productUnits.id,
        identifier: productUnits.identifier,
        productName: products.name,
        productId: productUnits.productId,
      })
      .from(inspectionItems)
      .innerJoin(productUnits, eq(productUnits.id, inspectionItems.productUnitId))
      .innerJoin(products, eq(products.id, productUnits.productId))
      .where(
        and(
          eq(inspectionItems.inspectionId, inspectionId),
          eq(inspectionItems.overallCondition, "damaged"),
          eq(products.storeId, store.id),
        ),
      );

    const damagedUnitsById = new Map<string, (typeof damagedUnits)[number]>();
    for (const unit of damagedUnits) {
      if (!damagedUnitsById.has(unit.id)) {
        damagedUnitsById.set(unit.id, unit);
      }
    }

    const uniqueDamagedUnits = Array.from(damagedUnitsById.values());

    if (uniqueDamagedUnits.length > 0) {
      repairDowntimeSuggestion = { units: uniqueDamagedUnits };
    }
  }

  revalidatePath(`/dashboard/reservations/${inspection.reservationId}`);

  await captureReservationActionSucceeded({
    distinctId: handelnderId,
    storeId: store.id,
    reservationId: inspection.reservationId,
    action:
      inspection.type === "departure"
        ? reservationAnalyticsActions.completeDepartureInspection
        : reservationAnalyticsActions.completeReturnInspection,
    properties: {
      has_damage: hasDamage,
      damaged_unit_count: repairDowntimeSuggestion?.units.length ?? 0,
    },
  });
  await captureTestInspection({
    storeId: store.id,
    reservationId: inspection.reservationId,
    type: inspection.type,
    step: "completed",
  });

  return { success: true, repairDowntimeSuggestion };
}

// ============================================================================
// Sign Inspection
// ============================================================================

export async function signInspection(
  inspectionId: string,
  data: SignInspectionInput,
): Promise<{ success?: boolean; error?: string }> {
  const store = await getCurrentStore();
  if (!store) {
    return { error: "errors.unauthorized" };
  }
  // Der Verlauf soll den Handelnden nennen, nicht den Eigentuemer des Betriebs
  // (elvis 6227b570b): handelnderId ist stores.user_id. null ist zulaessig:
  // reservation_activity.user_id und inspections.performed_by_id sind nullable.
  const handelnderId = await getCurrentUserId();

  const validated = signInspectionSchema.safeParse(data);
  if (!validated.success) {
    return { error: "errors.invalidData" };
  }

  const { customerSignature } = validated.data;

  // Get inspection and verify access
  const [inspection] = await db
    .select({
      id: inspections.id,
      reservationId: inspections.reservationId,
      type: inspections.type,
      status: inspections.status,
      odometerKm: inspections.odometerKm,
    })
    .from(inspections)
    .where(and(eq(inspections.id, inspectionId), eq(inspections.storeId, store.id)))
    .limit(1);

  if (!inspection) {
    return { error: "errors.inspectionNotFound" };
  }

  if (inspection.status === "signed") {
    return { error: "errors.inspectionAlreadySigned" };
  }

  // Elvis (elvis.4): ohne Kilometerstand wird ein Fahrzeugprotokoll nicht
  // unterschrieben -- auch nicht eines, das vor elvis.4 ohne Stand abgeschlossen wurde.
  if (inspection.odometerKm == null && (await reservationRequiresOdometer(inspection.reservationId))) {
    return { error: "errors.odometerRequired" };
  }

  const now = new Date();
  const requestHeaders = await headers();

  const written = await db.transaction(async (tx) => {
    if (!(await lockStoreReservation(tx, store.id, inspection.reservationId))) return false;
    // Update inspection with signature
    await tx
      .update(inspections)
      .set({
        status: "signed",
        customerSignature,
        signedAt: now,
        updatedAt: now,
      })
      .where(eq(inspections.id, inspectionId));

    // Log activity
    await tx.insert(reservationActivity).values({
      reservationId: inspection.reservationId,
      activityType: "inspection_signed",
      userId: handelnderId,
    });

    // Elvis (elvis.3, wie v2 / Stefan 23.12.2026): die Unterschrift des Kunden im
    // Abholprotokoll unterschreibt zugleich den Mietvertrag -- im Laden, mit derselben
    // gezeichneten Unterschrift und dem Namen des Kunden. Ein schon unterschriebener Vertrag
    // bleibt wie er ist (acceptReservationContract schreibt nur bei signedAt IS NULL), ebenso
    // eine abgeschlossene oder stornierte Buchung. Das Rueckgabeprotokoll unterschreibt nichts.
    if (inspection.type !== "departure") return { contractSigned: false };
    const [signer] = await tx
      .select({ firstName: customers.firstName, lastName: customers.lastName })
      .from(reservations)
      .innerJoin(customers, eq(customers.id, reservations.customerId))
      .where(eq(reservations.id, inspection.reservationId))
      .limit(1);
    const signerName = signer ? `${signer.firstName} ${signer.lastName}`.trim() : "";
    const accepted = await acceptReservationContract({
      tx,
      reservationId: inspection.reservationId,
      storeId: store.id,
      headers: requestHeaders,
      method: "in_store",
      drawnSignature: { userId: handelnderId, signerName: signerName || "-", image: customerSignature },
      source: "inspection",
    });
    return { contractSigned: accepted.ok };
  });
  if (!written) {
    return { error: "errors.inspectionNotFound" };
  }

  if (written.contractSigned) {
    // Wie die Unterschrift im Laden: der Vertrag wird mit der Unterschrift neu erzeugt. Scheitert
    // das, gilt die Unterschrift trotzdem; der Vertrag entsteht beim naechsten Abruf neu.
    try {
      await generateContract({ reservationId: inspection.reservationId, regenerate: true });
    } catch (error) {
      log.error("reservation", `contract regeneration after inspection signature failed: ${String(error)}`);
    }
    revalidatePath("/dashboard/reservations");
  }

  revalidatePath(`/dashboard/reservations/${inspection.reservationId}`);

  await captureReservationActionSucceeded({
    distinctId: handelnderId,
    storeId: store.id,
    reservationId: inspection.reservationId,
    action:
      inspection.type === "departure"
        ? reservationAnalyticsActions.signDepartureInspection
        : reservationAnalyticsActions.signReturnInspection,
  });

  return { success: true };
}

// ============================================================================
// Get Inspection
// ============================================================================

export async function getInspection(inspectionId: string) {
  const store = await getCurrentStore();
  if (!store) {
    return null;
  }

  const [inspection] = await db
    .select()
    .from(inspections)
    .where(and(eq(inspections.id, inspectionId), eq(inspections.storeId, store.id)))
    .limit(1);

  if (!inspection) {
    return null;
  }

  // Get items
  const items = await db
    .select()
    .from(inspectionItems)
    .where(eq(inspectionItems.inspectionId, inspectionId));

  // Get photos
  const photos = await db
    .select()
    .from(inspectionPhotos)
    .where(eq(inspectionPhotos.inspectionItemId, items.length > 0 ? items[0].id : ""));

  return {
    ...inspection,
    items,
    photos,
  };
}

// ============================================================================
// Get Inspections for Reservation
// ============================================================================

export async function getReservationInspections(reservationId: string) {
  const store = await getCurrentStore();
  if (!store) {
    return [];
  }

  const result = await db
    .select()
    .from(inspections)
    .where(and(eq(inspections.reservationId, reservationId), eq(inspections.storeId, store.id)));

  return result;
}

// ============================================================================
// Delete Photo
// ============================================================================

export async function deleteInspectionPhoto(
  photoId: string,
): Promise<{ success?: boolean; error?: string }> {
  const store = await getCurrentStore();
  if (!store) {
    return { error: "errors.unauthorized" };
  }

  // Verify photo belongs to store's inspection
  const [photo] = await db
    .select({
      id: inspectionPhotos.id,
      photoKey: inspectionPhotos.photoKey,
      thumbnailKey: inspectionPhotos.thumbnailKey,
    })
    .from(inspectionPhotos)
    .innerJoin(inspectionItems, eq(inspectionItems.id, inspectionPhotos.inspectionItemId))
    .innerJoin(inspections, eq(inspections.id, inspectionItems.inspectionId))
    .where(and(eq(inspectionPhotos.id, photoId), eq(inspections.storeId, store.id)))
    .limit(1);

  if (!photo) {
    return { error: "errors.photoNotFound" };
  }

  // The row first, so no photo ever points at a deleted file; then its files,
  // unless another photo of the store still uses them. A file the storage
  // fails to delete stays behind, unused.
  await db.delete(inspectionPhotos).where(eq(inspectionPhotos.id, photoId));

  const folder: ImageFolder = { kind: "inspection", storeId: store.id };
  const keys = photo.thumbnailKey ? [photo.photoKey, photo.thumbnailKey] : [photo.photoKey];
  for (const key of keys) {
    try {
      await deleteImageUnlessReferenced(key, folder, () => getImageFiles().delete(key));
    } catch (error) {
      if (!(error instanceof FilesError && error.code === "NotFound")) {
        log.warn({
          inspectionPhoto: { event: "file_delete_failed" },
          error: { name: error instanceof Error ? error.name : "UnknownError" },
        });
      }
    }
  }

  return { success: true };
}
