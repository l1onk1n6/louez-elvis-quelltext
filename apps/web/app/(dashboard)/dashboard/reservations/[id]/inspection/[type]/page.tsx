import { notFound, redirect } from "next/navigation";

import { and, eq, inArray } from "drizzle-orm";
import { getTranslations } from "next-intl/server";

import { db } from "@louez/db";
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
  reservationItemUnits,
  reservationItems,
  reservations,
  users,
} from "@louez/db";
import { DEFAULT_INSPECTION_SETTINGS } from "@louez/types";
import type { ConditionRating, InspectionType } from "@louez/types";

import { DashboardBreadcrumbLabel } from "@/components/dashboard/dashboard-breadcrumbs-context";

import { buildInitialInspections, isInspectionResumable } from "@/lib/reservations/inspection-draft";
import { isDepositWaivable } from "@/lib/reservations/deposit-waiver";
import {
  isRippaAccessory,
  usesOperatingHours,
  withOperatingHoursNote,
} from "@/lib/reservations/inspection-evidence";
import { requiresOdometerForCategory } from "@/lib/reservations/mileage";
import { loadLateReturnItems } from "@/lib/reservations/late-return.server";
import type { LateReturnPreview } from "./components/late-return-notice";
import { getCurrentStore } from "@/lib/store-context";

import { InspectionView } from "./components/inspection-view";
import { InspectionWizard } from "./components/inspection-wizard";

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const instant = false;

interface PageProps {
  params: Promise<{
    id: string;
    type: string;
  }>;
}

type InspectionWizardItem = {
  id: string;
  reservationItemId: string;
  quantity: number;
  productUnitId: string | null;
  unitIdentifier: string | null;
  product: {
    id: string;
    name: string;
    images: string[];
  };
  /** Pflichtansichten (elvis inspection-evidence): beschriftete Fotos je Fahrzeug. */
  requiresVehicleViews: boolean;
  usesOperatingHours: boolean;
};

export default async function InspectionPage({ params }: PageProps) {
  const { id: reservationId, type } = await params;

  // Validate type
  if (type !== "departure" && type !== "return") {
    notFound();
  }

  const inspectionType = type as InspectionType;

  const store = await getCurrentStore();
  if (!store) {
    redirect("/login");
  }

  const settings = store.settings as {
    inspection?: typeof DEFAULT_INSPECTION_SETTINGS;
  } | null;
  const inspectionSettings = settings?.inspection || DEFAULT_INSPECTION_SETTINGS;

  // Check if inspections are enabled
  if (!inspectionSettings.enabled) {
    redirect(`/dashboard/reservations/${reservationId}`);
  }

  // Everything the page may need, at once: each query is a round trip, and
  // waiting on one before the next made opening the inspection slow.
  const [[reservation], [existingInspection], reservationItemsData] = await Promise.all([
    db
      .select({
        id: reservations.id,
        number: reservations.number,
        status: reservations.status,
        source: reservations.source,
        depositAmount: reservations.depositAmount,
        depositStatus: reservations.depositStatus,
        dailyMileageAllowanceKm: reservations.dailyMileageAllowanceKm,
        startDate: reservations.startDate,
        endDate: reservations.endDate,
        pickedUpAt: reservations.pickedUpAt,
        customerFirstName: customers.firstName,
        customerLastName: customers.lastName,
      })
      .from(reservations)
      .leftJoin(customers, eq(customers.id, reservations.customerId))
      .where(and(eq(reservations.id, reservationId), eq(reservations.storeId, store.id)))
      .limit(1),
    db
      .select({
        id: inspections.id,
        type: inspections.type,
        status: inspections.status,
        hasDamage: inspections.hasDamage,
        notes: inspections.notes,
        performedById: inspections.performedById,
        createdAt: inspections.createdAt,
        signedAt: inspections.signedAt,
        customerSignature: inspections.customerSignature,
        odometerKm: inspections.odometerKm,
        excessKm: inspections.excessKm,
        mileageChargeAmount: inspections.mileageChargeAmount,
      })
      .from(inspections)
      .innerJoin(reservations, eq(reservations.id, inspections.reservationId))
      .where(
        and(
          eq(inspections.reservationId, reservationId),
          eq(reservations.storeId, store.id),
          eq(inspections.type, inspectionType),
        ),
      )
      .limit(1),
    db
      .select({
        id: reservationItems.id,
        quantity: reservationItems.quantity,
        productId: reservationItems.productId,
        productName: products.name,
        productImages: products.images,
        categoryName: categories.name,
      })
      .from(reservationItems)
      .innerJoin(products, eq(products.id, reservationItems.productId))
      .leftJoin(categories, eq(categories.id, products.categoryId))
      .innerJoin(reservations, eq(reservations.id, reservationItems.reservationId))
      .where(
        and(eq(reservationItems.reservationId, reservationId), eq(reservations.storeId, store.id)),
      ),
  ]);

  if (!reservation) {
    notFound();
  }

  const tInspection = await getTranslations("dashboard.settings.inspection");
  const inspectionBreadcrumbLabel =
    inspectionType === "departure"
      ? tInspection("wizard.departureInspection")
      : tInspection("wizard.returnInspection");
  const breadcrumbLabels = (
    <>
      <DashboardBreadcrumbLabel
        pathname={`/dashboard/reservations/${reservationId}`}
        label={`#${reservation.number}`}
      />
      <DashboardBreadcrumbLabel label={inspectionBreadcrumbLabel} />
    </>
  );

  const customerName = reservation.customerFirstName
    ? `${reservation.customerFirstName} ${reservation.customerLastName ?? ""}`.trim()
    : "Client";

  // A finished inspection is only read. A draft goes back to the wizard
  // (elvis inspection-draft): createInspection reuses it, and its photos and
  // notes are prefilled, so a failed attempt never strands the team on a
  // read-only page.
  if (existingInspection && !isInspectionResumable(existingInspection.status)) {
    const [performer, items] = await Promise.all([
      existingInspection.performedById
        ? db
            .select({ name: users.name })
            .from(users)
            .where(eq(users.id, existingInspection.performedById))
            .limit(1)
            .then(([row]) => row)
        : Promise.resolve(undefined),
      db
        .select({
          id: inspectionItems.id,
          productSnapshot: inspectionItems.productSnapshot,
          overallCondition: inspectionItems.overallCondition,
          notes: inspectionItems.notes,
          operatingHours: inspectionItems.operatingHours,
        })
        .from(inspectionItems)
        .where(eq(inspectionItems.inspectionId, existingInspection.id)),
    ]);
    const performedByName = performer?.name || null;

    // Every item's photos in one query.
    const photos =
      items.length > 0
        ? await db
            .select({
              id: inspectionPhotos.id,
              inspectionItemId: inspectionPhotos.inspectionItemId,
              photoUrl: inspectionPhotos.photoUrl,
              thumbnailUrl: inspectionPhotos.thumbnailUrl,
              caption: inspectionPhotos.caption,
            })
            .from(inspectionPhotos)
            .where(
              inArray(
                inspectionPhotos.inspectionItemId,
                items.map((item) => item.id),
              ),
            )
        : [];

    const itemsWithPhotos = items.map((item) => {
      const productSnapshot = item.productSnapshot as {
        name?: string;
        unitIdentifier?: string | null;
      };
      const productName = productSnapshot?.unitIdentifier
        ? `${productSnapshot.name || "Équipement"} — ${productSnapshot.unitIdentifier}`
        : productSnapshot?.name || "Équipement";

      return {
        id: item.id,
        productName,
        condition: item.overallCondition as ConditionRating,
        notes: withOperatingHoursNote(item.notes, item.operatingHours),
        photos: photos
          .filter((photo) => photo.inspectionItemId === item.id)
          .map((p) => ({
            id: p.id,
            url: p.photoUrl,
            thumbnailUrl: p.thumbnailUrl,
            caption: p.caption,
          })),
      };
    });

    return (
      <>
        {breadcrumbLabels}
        <InspectionView
          inspection={{
            id: existingInspection.id,
            type: existingInspection.type as InspectionType,
            status: existingInspection.status as "draft" | "completed" | "signed",
            hasDamage: existingInspection.hasDamage,
            notes: existingInspection.notes,
            performedByName,
            createdAt: existingInspection.createdAt,
            signedAt: existingInspection.signedAt,
            customerSignature: existingInspection.customerSignature,
            odometerKm: existingInspection.odometerKm,
            excessKm: existingInspection.excessKm,
            mileageChargeAmount: existingInspection.mileageChargeAmount,
            items: itemsWithPhotos,
          }}
          reservationId={reservationId}
          reservationNumber={reservation.number}
          customerName={customerName}
          requireSignature={inspectionSettings.requireCustomerSignature}
          unlimitedMileage={reservation.dailyMileageAllowanceKm === 0}
        />
      </>
    );
  }

  // Validate reservation status for creating new inspection
  if (inspectionType === "departure" && reservation.status !== "confirmed") {
    redirect(`/dashboard/reservations/${reservationId}`);
  }

  if (inspectionType === "return" && reservation.status !== "ongoing") {
    redirect(`/dashboard/reservations/${reservationId}`);
  }

  const reservationItemIds = reservationItemsData.map((item) => item.id);
  const assignedUnits =
    reservationItemIds.length > 0
      ? await db
          .select({
            reservationItemId: reservationItemUnits.reservationItemId,
            productUnitId: productUnits.id,
            identifier: productUnits.identifier,
          })
          .from(reservationItemUnits)
          .innerJoin(productUnits, eq(productUnits.id, reservationItemUnits.productUnitId))
          .where(inArray(reservationItemUnits.reservationItemId, reservationItemIds))
      : [];

  const assignedUnitsByItemId = new Map<
    string,
    Array<{ productUnitId: string; identifier: string }>
  >();

  for (const unit of assignedUnits) {
    const units = assignedUnitsByItemId.get(unit.reservationItemId) ?? [];
    units.push({
      productUnitId: unit.productUnitId,
      identifier: unit.identifier,
    });
    assignedUnitsByItemId.set(unit.reservationItemId, units);
  }

  const formattedItems = reservationItemsData
    .filter((item) => item.productId !== null)
    .flatMap<InspectionWizardItem>((item) => {
      const product = {
        id: item.productId as string,
        name: item.productName,
        images: (item.productImages as string[]) || [],
      };
      // Wie createInspection (elvis.13): Bagger (Betriebsstunden) und RIPPA-Zubehoer
      // brauchen die fuenf Fahrzeugansichten nicht.
      const requiresVehicleViews =
        !usesOperatingHours(item.categoryName) && !isRippaAccessory(item.categoryName);
      const itemUsesOperatingHours = usesOperatingHours(item.categoryName);
      const itemAssignedUnits = assignedUnitsByItemId.get(item.id) ?? [];

      if (itemAssignedUnits.length === 0) {
        return [
          {
            id: item.id,
            reservationItemId: item.id,
            quantity: item.quantity,
            productUnitId: null,
            unitIdentifier: null,
            product,
            requiresVehicleViews,
            usesOperatingHours: itemUsesOperatingHours,
          },
        ];
      }

      const unitRows = itemAssignedUnits.map((unit) => ({
        id: `${item.id}-${unit.productUnitId}`,
        reservationItemId: item.id,
        quantity: 1,
        productUnitId: unit.productUnitId,
        unitIdentifier: unit.identifier,
        product,
        requiresVehicleViews,
        usesOperatingHours: itemUsesOperatingHours,
      }));

      const unassignedQuantity = item.quantity - itemAssignedUnits.length;
      if (unassignedQuantity <= 0) {
        return unitRows;
      }

      return [
        ...unitRows,
        {
          id: item.id,
          reservationItemId: item.id,
          quantity: unassignedQuantity,
          productUnitId: null,
          unitIdentifier: null,
          product,
          requiresVehicleViews,
          usesOperatingHours: itemUsesOperatingHours,
        },
      ];
    });

  let initialInspections: ReturnType<typeof buildInitialInspections> | undefined;
  if (existingInspection) {
    const draftItems = await db
      .select({
        id: inspectionItems.id,
        reservationItemId: inspectionItems.reservationItemId,
        productUnitId: inspectionItems.productUnitId,
        overallCondition: inspectionItems.overallCondition,
        notes: inspectionItems.notes,
        operatingHours: inspectionItems.operatingHours,
      })
      .from(inspectionItems)
      .where(eq(inspectionItems.inspectionId, existingInspection.id));
    const draftPhotos = draftItems.length
      ? await db
          .select({
            id: inspectionPhotos.id,
            inspectionItemId: inspectionPhotos.inspectionItemId,
            photoKey: inspectionPhotos.photoKey,
            photoUrl: inspectionPhotos.photoUrl,
            thumbnailKey: inspectionPhotos.thumbnailKey,
            thumbnailUrl: inspectionPhotos.thumbnailUrl,
            caption: inspectionPhotos.caption,
          })
          .from(inspectionPhotos)
          .where(
            inArray(
              inspectionPhotos.inspectionItemId,
              draftItems.map(({ id }) => id),
            ),
          )
          .orderBy(inspectionPhotos.displayOrder)
      : [];
    // The wizard sends bare file names (inspectionPhotoSchema); the stored key
    // carries the store's folder.
    const folderPrefix = `${store.id}/inspections/`;
    initialInspections = buildInitialInspections(
      draftItems.map((item) => ({
        reservationItemId: item.reservationItemId,
        productUnitId: item.productUnitId,
        overallCondition: item.overallCondition,
        notes: item.notes,
        photos: draftPhotos
          .filter((photo) => photo.inspectionItemId === item.id)
          .map((photo) => ({
            ...photo,
            photoKey: photo.photoKey.startsWith(folderPrefix)
              ? photo.photoKey.slice(folderPrefix.length)
              : photo.photoKey,
          })),
      })),
    );
  }

  // elvis: Personenwagen/Bus/Transporter -> Kilometerstand Pflicht; Rueckgabe: Abholstand
  // derselben Vermietung, damit der Assistent einen zu kleinen Wert sofort
  // meldet. Der Server prueft erneut.
  const requiresOdometer = reservationItemsData.some(
    (item) => item.productId !== null && requiresOdometerForCategory(item.categoryName),
  );
  let departureOdometerKm: number | null = null;
  if (inspectionType === "return") {
    const [departureInspection] = await db
      .select({ odometerKm: inspections.odometerKm })
      .from(inspections)
      .where(
        and(eq(inspections.reservationId, reservationId), eq(inspections.type, "departure")),
      )
      .limit(1);
    departureOdometerKm = departureInspection?.odometerKm ?? null;
  }

  // Rueckgabe (elvis.17): Hinweis «Verspätet zurück …» mit derselben Rechnung wie der Server.
  const lateReturnPreview: LateReturnPreview | null =
    inspectionType === "return"
      ? {
          bookedEnd: reservation.endDate.toISOString(),
          earliest: (reservation.pickedUpAt ?? reservation.startDate).toISOString(),
          items: await loadLateReturnItems(db, [reservationId]),
          dailyMileageAllowanceKm: reservation.dailyMileageAllowanceKm,
          timezone: (store.settings as { timezone?: string } | null)?.timezone || "Europe/Zurich",
          currency: (store.settings as { currency?: string } | null)?.currency || "CHF",
        }
      : null;

  // Abholung (elvis.13): Online-Fuehrerausweis vorhanden? Kaution abwaehlbar?
  // Gleiche Regeln wie completeInspection; der Server prueft erneut.
  let hasOnlineLicenseUpload = false;
  let depositWaivable = false;
  if (inspectionType === "departure") {
    const [[onlineUpload], [collectedDeposit]] = await Promise.all([
      db
        .select({ id: marketplaceLicenseUploads.id })
        .from(marketplaceLicenseUploads)
        .where(
          and(
            eq(marketplaceLicenseUploads.storeId, store.id),
            eq(marketplaceLicenseUploads.reservationId, reservationId),
          ),
        )
        .limit(1),
      db
        .select({ id: payments.id })
        .from(payments)
        .where(
          and(
            eq(payments.reservationId, reservationId),
            eq(payments.type, "deposit"),
            eq(payments.status, "completed"),
          ),
        )
        .limit(1),
    ]);
    hasOnlineLicenseUpload = Boolean(onlineUpload);
    depositWaivable = isDepositWaivable({
      source: reservation.source,
      depositAmount: Number(reservation.depositAmount),
      depositStatus: reservation.depositStatus,
      hasCompletedDepositPayment: Boolean(collectedDeposit),
    });
  }

  return (
    <>
      {breadcrumbLabels}
      <InspectionWizard
        hasOnlineLicenseUpload={hasOnlineLicenseUpload}
        depositWaivable={depositWaivable}
        requiresOdometer={requiresOdometer}
        unlimitedMileage={reservation.dailyMileageAllowanceKm === 0}
        departureOdometerKm={departureOdometerKm}
        lateReturnPreview={lateReturnPreview}
        initialInspections={initialInspections}
        reservationId={reservationId}
        reservationNumber={reservation.number}
        customerName={customerName}
        type={inspectionType}
        items={formattedItems}
        requireSignature={inspectionSettings.requireCustomerSignature}
        maxPhotosPerItem={inspectionSettings.maxPhotosPerItem}
      />
    </>
  );
}
