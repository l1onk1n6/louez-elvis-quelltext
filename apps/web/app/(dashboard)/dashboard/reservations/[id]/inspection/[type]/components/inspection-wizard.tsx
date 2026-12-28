"use client";

import { useCallback, useMemo, useRef, useState } from "react";

import { useRouter } from "next/navigation";

import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Camera, FileCheck } from "lucide-react";
import { useTranslations } from "next-intl";

import type { ConditionRating, InspectionType } from "@louez/types";
import { Badge, Button, Textarea, toastManager } from "@louez/ui";
import { Tooltip, TooltipContent, TooltipTrigger } from "@louez/ui";
import { Kbd } from "@louez/ui/components/kbd";
import { useCopyToClipboard } from "@louez/ui/hooks/use-copy-to-clipboard";
import { cn } from "@louez/utils";

import { invalidateReservationDetail } from "@/lib/orpc/invalidation";
import { ProductImage } from "@/components/product/product-image";
import { useBackTo } from "@/hooks/use-back-to";
import { useLeaveGuard } from "@/hooks/use-leave-guard";
import {
  DRIVER_LICENSE_PHOTO_LABEL,
  EXCAVATOR_PHOTO_LABELS,
  hasDriverLicensePhoto,
  hasOperatingHoursPhoto,
  isOperatingHours,
  REQUIRED_INSPECTION_PHOTO_LABELS,
} from "@/lib/reservations/inspection-evidence";
import { checkReturnOdometer, formatReturnOdometerHint } from "@/lib/reservations/odometer-rules";

import { ReadingSection } from "../../../reservation-reading-sections";
import { QuickConditionSelector, quickToFullCondition } from "./condition-selector";
import { type CapturedPhoto, PhotoCapture } from "./photo-capture";
import { RepairDowntimeSuggestionDialog } from "./repair-downtime-suggestion-dialog";
import { SignaturePad } from "./signature-pad";
import { reservationLinesByUnit } from "./util.repair-downtime";
import { InspectionView } from "./inspection-view";
import { LateReturnNotice, type LateReturnPreview } from "./late-return-notice";

interface ReservationItem {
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
  /** Pflichtansichten (elvis inspection-evidence); fehlt in der Landing-Demo. */
  requiresVehicleViews?: boolean;
  /** Bagger (elvis.13): Betriebsstunden + Foto der Anzeige statt Fahrzeugansichten. */
  usesOperatingHours?: boolean;
}

/** Was dieser Position fuer den Abschluss fehlt (gleiche Regel wie createInspection). */
function missingEvidence(item: ReservationItem, inspection: ItemInspection | undefined) {
  const photos = inspection?.photos ?? [];
  const isImage = (key: string) => /\.(jpe?g|png|gif|webp)$/i.test(key.split("?")[0] ?? key);
  const missingViews = item.requiresVehicleViews
    ? REQUIRED_INSPECTION_PHOTO_LABELS.filter(
        (label) => !photos.some((photo) => photo.caption === label && isImage(photo.key)),
      )
    : item.usesOperatingHours && !hasOperatingHoursPhoto(photos)
      ? [...EXCAVATOR_PHOTO_LABELS]
      : [];
  const operatingHoursMissing =
    item.usesOperatingHours === true && !isOperatingHours(inspection?.operatingHours);
  const damageWithoutImage =
    inspection?.condition === "damage" &&
    !photos.some((photo) => /\.(jpe?g|png|gif|webp|mp4|mov|webm)$/i.test(photo.key));
  return { missingViews, damageWithoutImage, operatingHoursMissing };
}

interface InspectionWizardProps {
  reservationId: string;
  reservationNumber: string;
  customerName: string;
  type: InspectionType;
  items: ReservationItem[];
  requireSignature: boolean;
  maxPhotosPerItem: number;
  onComplete?: () => void;
  /** Local preview: no uploads, persistence, cleanup requests or navigation. */
  readOnly?: boolean;
  initialInspections?: Record<string, Pick<ItemInspection, "condition" | "notes" | "photos">>;
  /** elvis: Auto/Transporter in der Buchung -- Kilometerstand Pflicht (wie completeInspection). */
  requiresOdometer?: boolean;
  /** Abholstand derselben Vermietung, fuer die Pruefung am Schalter bei der Rueckgabe. */
  departureOdometerKm?: number | null;
  /** Elvis (kilometer, vor Livegang): die Buchung traegt unbegrenzte Kilometer -- deutlich zeigen. */
  unlimitedMileage?: boolean;
  /** Abholung: zu dieser Buchung liegt ein Online-Upload des Fuehrerausweises. */
  hasOnlineLicenseUpload?: boolean;
  /** Abholung: Kaution darf abgewaehlt werden (deposit-waiver, gleiche Regel wie der Server). */
  depositWaivable?: boolean;
  /** Rueckgabe (elvis.17): Daten fuer den Hinweis zur verspaeteten Rueckgabe. */
  lateReturnPreview?: LateReturnPreview | null;
}

type QuickCondition = "ok" | "wear" | "damage";

interface ItemInspection {
  reservationItemId: string;
  productUnitId: string | null;
  condition: QuickCondition;
  notes: string;
  photos: CapturedPhoto[];
  operatingHours?: number;
}

interface RepairDowntimeSuggestionState {
  units: Array<{
    id: string;
    identifier: string;
    productName: string;
    productId: string;
  }>;
}

// ============================================================================
// One item's row
// ============================================================================

interface ItemRowProps {
  index: number;
  item: ReservationItem;
  inspection: ItemInspection;
  maxPhotos: number;
  readOnly: boolean;
  /** Erste Position der Abholung: Knopf fuer das Foto «Führerausweis». */
  offerLicenseLabel?: boolean;
  onChange: (data: Partial<ItemInspection>) => void;
}

/**
 * The item, its state on the right (OK until said otherwise), and the camera
 * beside it. Photos and the note open under the item: by themselves when it is
 * worn or damaged, on the camera otherwise.
 */
function ItemRow({
  index,
  item,
  inspection,
  maxPhotos,
  readOnly,
  offerLicenseLabel = false,
  onChange,
}: ItemRowProps) {
  const t = useTranslations("dashboard.settings.inspection");
  const [opened, setOpened] = useState(false);
  // The camera's click while the row is closed: the picker opens once it shows.
  const [pickOnOpen, setPickOnOpen] = useState(false);
  const pickerRef = useRef<(() => void) | null>(null);
  const hasIssue = inspection.condition !== "ok";
  const needsViews = !readOnly && item.requiresVehicleViews === true;
  const isExcavator = !readOnly && item.usesOperatingHours === true;
  const licenseLabel =
    !readOnly && offerLicenseLabel && !hasDriverLicensePhoto(inspection.photos)
      ? [DRIVER_LICENSE_PHOTO_LABEL]
      : [];
  const evidenceLabels = [
    ...(needsViews ? REQUIRED_INSPECTION_PHOTO_LABELS : isExcavator ? EXCAVATOR_PHOTO_LABELS : []),
    ...licenseLabel,
  ];
  const expanded =
    needsViews ||
    isExcavator ||
    licenseLabel.length > 0 ||
    opened ||
    hasIssue ||
    inspection.photos.length > 0 ||
    inspection.notes.trim() !== "";
  // The camera takes a photo: the row opens if it was closed, and the picker opens
  // either way (it no longer only folds the row).
  const takePhoto = () => {
    if (expanded && pickerRef.current) {
      pickerRef.current();
      return;
    }
    setOpened(true);
    setPickOnOpen(true);
  };

  return (
    <li
      data-demo-target={`inspection-row-${index}`}
      className="py-l edge-t-s first:edge-t-none first:pt-zero"
    >
      <div className="flex flex-wrap items-center gap-x-l gap-y-m">
        <div className="flex min-w-[min(100%,14rem)] flex-1 items-center gap-l">
          <ProductImage
            src={item.product.images[0]}
            alt=""
            sizes="54px"
            containerClassName="h-10 shrink-0 rounded-md"
          />
          <div className="min-w-0 flex-1">
            <p className="truncate text-body-m font-medium">{item.product.name}</p>
            <p className="text-muted-foreground text-body-s">
              {item.unitIdentifier ? (
                <span className="font-data">{item.unitIdentifier}</span>
              ) : (
                `${t("wizard.quantity")} : ${item.quantity}`
              )}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-s">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size={inspection.photos.length > 0 ? "sm" : "icon-sm"}
                  aria-label={t("wizard.addPhoto")}
                  aria-expanded={expanded}
                  disabled={!readOnly && inspection.photos.length >= maxPhotos}
                  onClick={takePhoto}
                />
              }
            >
              <Camera data-slot="icon" />
              {inspection.photos.length > 0 ? inspection.photos.length : null}
            </TooltipTrigger>
            <TooltipContent>{t("wizard.addPhoto")}</TooltipContent>
          </Tooltip>
          <QuickConditionSelector
            value={inspection.condition}
            onChange={(condition) => onChange({ condition })}
          />
        </div>
      </div>

      {expanded ? (
        <div className="mt-l space-y-m sm:ps-[calc(2.5rem*4/3+var(--space-l))]">
          <PhotoCapture
            compact
            pickerRef={pickerRef}
            openOnMount={pickOnOpen}
            photos={inspection.photos}
            onPhotosChange={(photos) => onChange({ photos })}
            maxPhotos={maxPhotos}
            readOnly={readOnly}
            evidenceLabels={evidenceLabels.length > 0 ? evidenceLabels : undefined}
          />
          {isExcavator ? (
            <div className="space-y-xs">
              <label
                htmlFor={`operating-hours-${item.id}`}
                className="text-body-m font-medium"
              >
                Betriebsstunden
              </label>
              <input
                id={`operating-hours-${item.id}`}
                data-operating-hours=""
                type="number"
                inputMode="decimal"
                min={0}
                step={0.01}
                required
                value={inspection.operatingHours ?? ""}
                onChange={(event) =>
                  onChange({
                    operatingHours:
                      event.target.value === "" ? undefined : event.target.valueAsNumber,
                  })
                }
                className={cn(
                  "border-input bg-background h-10 w-full rounded-md border px-3 py-2 text-base",
                  !isOperatingHours(inspection.operatingHours) && "border-destructive",
                )}
              />
            </div>
          ) : null}
          {!readOnly && missingEvidence(item, inspection).damageWithoutImage ? (
            <p data-evidence-damage="" className="text-body-s text-destructive">
              Schaden nur mit Bild- oder Videobeleg.
            </p>
          ) : null}
          <Textarea
            data-demo-target={index === 0 ? "inspection-item-notes" : undefined}
            aria-label={t("wizard.notes")}
            value={inspection.notes}
            onChange={(event) => onChange({ notes: event.target.value })}
            placeholder={t("wizard.notesPlaceholder")}
            rows={2}
          />
        </div>
      ) : null}
    </li>
  );
}

// ============================================================================
// The inspection
// ============================================================================

/**
 * The whole inspection on one page: every item with its state, photos and
 * note, then the general notes and, when the store asks for it, the customer's
 * signature. Nothing hides behind a step, and anything can still be changed
 * until it is completed.
 */
export function InspectionWizard({
  reservationId,
  reservationNumber,
  customerName,
  type,
  items,
  requireSignature,
  maxPhotosPerItem,
  onComplete,
  readOnly = false,
  initialInspections,
  requiresOdometer = false,
  unlimitedMileage = false,
  departureOdometerKm = null,
  hasOnlineLicenseUpload = false,
  depositWaivable = false,
  lateReturnPreview = null,
}: InspectionWizardProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const t = useTranslations("dashboard.settings.inspection");
  const tReservations = useTranslations("dashboard.reservations");
  const tErrors = useTranslations("errors");

  const [inspections, setInspections] = useState<Map<string, ItemInspection>>(() => {
    const map = new Map<string, ItemInspection>();
    items.forEach((item) => {
      map.set(item.id, {
        reservationItemId: item.reservationItemId,
        productUnitId: item.productUnitId,
        condition: "ok",
        notes: "",
        photos: [],
        ...initialInspections?.[item.id],
      });
    });
    return map;
  });
  const [globalNotes, setGlobalNotes] = useState("");
  const [odometerKm, setOdometerKm] = useState<number | null>(null);
  const [licenseCheckedOnline, setLicenseCheckedOnline] = useState(false);
  const [waiveDeposit, setWaiveDeposit] = useState(false);
  const [actualReturnAt, setActualReturnAt] = useState<string | null>(null);
  const [signature, setSignature] = useState<string | null>(null);
  const [completedAt, setCompletedAt] = useState<Date | null>(null);
  // Saved on the server: nothing is at stake any more (the repair dialog's links leave freely).
  const [saved, setSaved] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [repairDowntimeSuggestion, setRepairDowntimeSuggestion] =
    useState<RepairDowntimeSuggestionState | null>(null);

  const { copy: copyNumber } = useCopyToClipboard({
    onCopy: () => toastManager.add({ title: tReservations("numberCopied"), type: "success" }),
    onError: () => toastManager.add({ title: tReservations("numberCopyError"), type: "error" }),
  });

  // A photo taken, a state other than OK, a note or the signature: leaving
  // the inspection before it is saved asks first. Saved, nothing is at stake.
  const hasEnteredSomething =
    !readOnly &&
    completedAt === null &&
    !saved &&
    (signature !== null ||
      globalNotes.trim() !== "" ||
      Array.from(inspections.values()).some(
        (inspection) =>
          inspection.photos.length > 0 ||
          inspection.condition !== "ok" ||
          inspection.notes.trim() !== "",
      ));
  const { guard, dialog: leaveGuardDialog } = useLeaveGuard(hasEnteredSomething);
  // Photos not saved yet are never deleted on unmount: with Cache Components,
  // leaving the page hides it in an <Activity> boundary, which runs effect
  // cleanups but keeps this state, so the inspection would later save keys of
  // deleted files (Gleap #847). An abandoned inspection leaves orphans.

  const tally = useMemo(() => {
    const counts = { ok: 0, wear: 0, damage: 0 };
    inspections.forEach((inspection) => {
      counts[inspection.condition]++;
    });
    return counts;
  }, [inspections]);

  // The summary before signing: the items found worn or damaged, and the photos taken.
  const issues = items.flatMap((item) => {
    const inspection = inspections.get(item.id);
    return inspection && inspection.condition !== "ok" ? [{ item, inspection }] : [];
  });
  const photoTotal = Array.from(inspections.values()).reduce(
    (sum, inspection) => sum + inspection.photos.length,
    0,
  );

  // Pflichtbelege wie createInspection/completeInspection: sonst lehnt der
  // Server ab, und der Knopf bliebe ohne Grund wirkungslos.
  const evidenceComplete =
    readOnly ||
    items.every((item) => {
      const { missingViews, damageWithoutImage, operatingHoursMissing } = missingEvidence(
        item,
        inspections.get(item.id),
      );
      return missingViews.length === 0 && !damageWithoutImage && !operatingHoursMissing;
    });
  // Fuehrerausweis bei jeder Abholung (elvis.13, gleiche Regel wie completeInspection).
  const hasLicensePhoto = Array.from(inspections.values()).some((entry) =>
    hasDriverLicensePhoto(entry.photos),
  );
  const licenseSatisfied =
    readOnly ||
    type !== "departure" ||
    hasLicensePhoto ||
    (hasOnlineLicenseUpload && licenseCheckedOnline);
  // Kilometerstand wie elvis: dieselbe Regel im Browser und auf dem Server.
  const odometerCheck =
    type === "return" && odometerKm !== null
      ? checkReturnOdometer({ returnOdometerKm: odometerKm, departureOdometerKm })
      : ({ valid: true } as const);
  const odometerProblem = odometerCheck.valid
    ? null
    : formatReturnOdometerHint(odometerCheck.departureOdometerKm);
  const odometerComplete =
    readOnly ||
    !requiresOdometer ||
    (odometerProblem === null &&
      odometerKm !== null &&
      Number.isInteger(odometerKm) &&
      odometerKm >= 0);
  const canComplete =
    (!requireSignature || !!signature) && evidenceComplete && odometerComplete && licenseSatisfied;
  // Elvis (elvis.4): fehlt der Kilometerstand, sagt der Assistent es am Feld und am Knopf.
  const odometerMissing = !readOnly && requiresOdometer && odometerKm === null;
  const ODOMETER_MISSING_TEXT =
    "Kilometerstand eintragen – ohne Kilometerstand lässt sich das Protokoll nicht abschliessen.";

  const handleInspectionChange = useCallback(
    (itemId: string, data: Partial<ItemInspection>) => {
      setInspections((prev) => {
        const updated = new Map(prev);
        const item = items.find((candidate) => candidate.id === itemId);
        const current = updated.get(itemId) || {
          reservationItemId: item?.reservationItemId ?? itemId,
          productUnitId: item?.productUnitId ?? null,
          condition: "ok" as const,
          notes: "",
          photos: [],
        };
        updated.set(itemId, { ...current, ...data });
        return updated;
      });
    },
    [items],
  );

  // The back arrow returns through the history when the reservation is where
  // the user came from: restored from the client cache, not rendered again.
  const goBack = useBackTo(`/dashboard/reservations/${reservationId}`);
  const backToReservation = useCallback(() => {
    router.push(`/dashboard/reservations/${reservationId}`);
  }, [reservationId, router]);

  const finishInspectionFlow = useCallback(() => {
    setRepairDowntimeSuggestion(null);
    onComplete?.();
    if (!readOnly) backToReservation();
  }, [onComplete, backToReservation, readOnly]);

  const handleSubmit = useCallback(async () => {
    if (readOnly) {
      setCompletedAt(new Date());
      onComplete?.();
      return;
    }
    setIsSubmitting(true);

    try {
      const itemsData = Array.from(inspections.values()).map((inspection) => ({
        reservationItemId: inspection.reservationItemId,
        productUnitId: inspection.productUnitId,
        overallCondition: quickToFullCondition(inspection.condition) as ConditionRating,
        notes: inspection.notes || null,
        ...(inspection.operatingHours !== undefined
          ? { operatingHours: inspection.operatingHours }
          : {}),
        fieldValues: [],
        photos: inspection.photos.map((photo) => ({
          key: photo.key,
          caption: photo.caption || null,
        })),
      }));

      const hasDamage = Array.from(inspections.values()).some((i) => i.condition === "damage");

      const { createInspection, completeInspection, signInspection } =
        await import("../../actions");

      const createResult = await createInspection({
        reservationId,
        type,
        notes: globalNotes || null,
        items: itemsData,
      });

      if (createResult.error || !createResult.inspectionId) {
        throw new Error(createResult.error || "Failed to create inspection");
      }

      const completeResult = await completeInspection(createResult.inspectionId, {
        notes: globalNotes || null,
        hasDamage,
        damageDescription: hasDamage
          ? Array.from(inspections.values())
              .filter((i) => i.condition === "damage")
              .map((i) => i.notes)
              .filter(Boolean)
              .join("; ") || null
          : null,
        estimatedDamageCost: null,
        odometerKm: requiresOdometer ? (odometerKm ?? undefined) : undefined,
        licenseCheckedOnline: type === "departure" ? licenseCheckedOnline : undefined,
        waiveDeposit: type === "departure" && depositWaivable ? waiveDeposit : undefined,
        actualReturnAt: type === "return" ? actualReturnAt : undefined,
      });

      if (completeResult.error) {
        throw new Error(completeResult.error);
      }

      if (requireSignature && signature) {
        const signResult = await signInspection(createResult.inspectionId, {
          customerSignature: signature,
        });

        if (signResult.error) {
          throw new Error(signResult.error);
        }
      }

      setSaved(true);
      toastManager.add({
        title: t("wizard.inspectionComplete"),
        type: "success",
      });
      await invalidateReservationDetail(queryClient, reservationId);

      if (type === "return" && completeResult.repairDowntimeSuggestion?.units.length) {
        setRepairDowntimeSuggestion(completeResult.repairDowntimeSuggestion);
        return;
      }

      finishInspectionFlow();
    } catch (error) {
      console.error("Inspection error:", error);
      const code = error instanceof Error ? error.message : "";
      toastManager.add({
        title:
          code === "errors.pickupEvidenceRequired" ||
          code === "errors.odometerBelowPreviousReturn" ||
          code === "errors.odometerBelowDeparture" ||
          code === "errors.odometerRequired" ||
          code === "errors.licenseEvidenceRequired" ||
          code === "errors.depositWaiverNotManual" ||
          code === "errors.depositWaiverAlreadyHandled"
            ? tErrors(code.replace("errors.", ""))
            : t("wizard.inspectionError"),
        type: "error",
      });
    } finally {
      setIsSubmitting(false);
    }
  }, [
    inspections,
    reservationId,
    type,
    globalNotes,
    odometerKm,
    requiresOdometer,
    requireSignature,
    signature,
    t,
    queryClient,
    finishInspectionFlow,
    readOnly,
    onComplete,
    tErrors,
  ]);

  const reservationLinesOfUnit = useMemo(() => reservationLinesByUnit(items), [items]);

  if (completedAt) {
    return (
      <InspectionView
        readOnly
        reservationId={reservationId}
        reservationNumber={reservationNumber}
        customerName={customerName}
        requireSignature={requireSignature}
        inspection={{
          id: `preview-${reservationId}-${type}`,
          type,
          status: signature ? "signed" : "completed",
          hasDamage: tally.damage > 0,
          notes: globalNotes || null,
          performedByName: null,
          createdAt: completedAt,
          signedAt: signature ? completedAt : null,
          customerSignature: signature,
          odometerKm,
          items: items.map((item) => {
            const inspection = inspections.get(item.id);
            return {
              id: item.id,
              productName: item.product.name,
              condition: quickToFullCondition(inspection?.condition ?? "ok"),
              notes: inspection?.notes || null,
              photos: (inspection?.photos ?? []).map((photo) => ({
                id: photo.id,
                url: photo.url,
                thumbnailUrl: photo.thumbnailUrl ?? null,
                caption: photo.caption ?? null,
              })),
            };
          }),
        }}
      />
    );
  }

  const completeButton = (demoTarget?: string) => (
    <Button
      data-demo-target={demoTarget}
      onClick={handleSubmit}
      isPending={isSubmitting}
      disabled={!canComplete}
    >
      <FileCheck data-slot="icon" />
      {t("wizard.complete")}
    </Button>
  );

  return (
    <div className="@container/detail mx-auto w-full max-w-3xl">
      {/* Header: the reservation page's own. */}
      <header className="flex items-center gap-m">
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("wizard.back")}
                className="-ms-m shrink-0"
                disabled={readOnly}
                onClick={() => guard(goBack)}
              />
            }
          >
            <ArrowLeft />
          </TooltipTrigger>
          <TooltipContent>{t("wizard.back")}</TooltipContent>
        </Tooltip>
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-l gap-y-xs">
          <h1 className="min-w-0 font-display text-body-xl font-medium wrap-anywhere @min-[40rem]/detail:text-display-xs">
            {t(`wizard.${type}Inspection`)}
          </h1>
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  className="shrink-0 cursor-copy corner-s outline-none focus-visible:ring-1 focus-visible:ring-ring/50 [&:hover>kbd]:bg-accent"
                  onClick={() => void copyNumber(reservationNumber)}
                />
              }
            >
              <Kbd className="h-6 px-s font-data text-body-s tabular-nums transition-colors">
                #{reservationNumber}
              </Kbd>
            </TooltipTrigger>
            <TooltipContent>{tReservations("copyNumber")}</TooltipContent>
          </Tooltip>
          <span className="text-muted-foreground min-w-0 truncate text-body-m">{customerName}</span>
        </div>
        <div className="hidden shrink-0 @min-[40rem]/detail:block">{completeButton()}</div>
      </header>

      <div className="mt-xl flex flex-col gap-xxl">
        <ReadingSection title={t("wizard.items")}>
          <p className="text-muted-foreground -mt-s mb-m text-body-s">
            {t("wizard.defaultOkHint")}
          </p>
          <ul>
            {items.map((item, index) => (
              <ItemRow
                key={item.id}
                index={index}
                item={item}
                inspection={
                  inspections.get(item.id) ?? {
                    reservationItemId: item.reservationItemId,
                    productUnitId: item.productUnitId,
                    condition: "ok",
                    notes: "",
                    photos: [],
                  }
                }
                maxPhotos={maxPhotosPerItem}
                readOnly={readOnly}
                offerLicenseLabel={type === "departure" && index === 0}
                onChange={(data) => handleInspectionChange(item.id, data)}
              />
            ))}
          </ul>
        </ReadingSection>

        {type === "departure" && !readOnly && (
          <ReadingSection title="Führerausweis">
            <div data-license-evidence="" className="space-y-s text-body-m">
              {hasLicensePhoto ? (
                <p>Führerausweis fotografiert und im Protokoll erfasst.</p>
              ) : hasOnlineLicenseUpload ? (
                <label className="flex items-start gap-s">
                  <input
                    type="checkbox"
                    data-license-checked-online=""
                    checked={licenseCheckedOnline}
                    onChange={(event) => setLicenseCheckedOnline(event.target.checked)}
                    className="mt-1"
                  />
                  <span>
                    Der online hochgeladene Führerausweis wurde kontrolliert und stimmt mit dem
                    Mieter überein.
                  </span>
                </label>
              ) : (
                <p className="text-destructive">
                  Es liegt kein Führerausweis vor. Beim ersten Fahrzeug ein Foto mit der
                  Beschriftung «Führerausweis» erfassen; ohne diesen Nachweis lässt sich die
                  Abholung nicht abschliessen.
                </p>
              )}
            </div>
          </ReadingSection>
        )}

        {type === "departure" && !readOnly && depositWaivable && (
          <ReadingSection title="Kaution">
            <label data-deposit-waiver="" className="flex items-start gap-s text-body-m">
              <input
                type="checkbox"
                checked={waiveDeposit}
                onChange={(event) => setWaiveDeposit(event.target.checked)}
                className="mt-1"
              />
              <span>
                Kaution für diese Buchung abwählen. Die Kaution entfällt; im Verlauf wird
                festgehalten, wer sie abgewählt hat.
              </span>
            </label>
          </ReadingSection>
        )}

        {type === "return" && !readOnly && lateReturnPreview && (
          <ReadingSection title="Rückgabezeit">
            <LateReturnNotice
              preview={lateReturnPreview}
              actualReturnAt={actualReturnAt}
              onActualReturnAtChange={setActualReturnAt}
            />
          </ReadingSection>
        )}

        {requiresOdometer && (
          <ReadingSection title="Kilometerstand">
            <div className="space-y-s">
              {unlimitedMileage && (
              <p
                className="rounded-md border-2 border-primary px-m py-s text-body-m font-heavy"
                data-elvis-unlimited-km
              >
                Unbegrenzte Kilometer – bei der Rückgabe werden keine Mehrkilometer berechnet.
              </p>
              )}
              <p className="text-body-m text-muted-foreground">
                Kilometerstand bei {type === "departure" ? "Übernahme" : "Rückgabe"} eintragen.
                {type === "return" && departureOdometerKm != null
                  ? ` Abholstand: ${departureOdometerKm.toLocaleString("de-CH")} km.`
                  : ""}
              </p>
              <label htmlFor="inspection-odometer" className="text-body-m font-medium">
                Kilometerstand (km)
              </label>
              <input
                id="inspection-odometer"
                type="number"
                inputMode="numeric"
                min={type === "return" && departureOdometerKm != null ? departureOdometerKm : 0}
                step={1}
                required={!readOnly}
                disabled={readOnly}
                aria-invalid={odometerProblem ? true : undefined}
                value={odometerKm ?? ""}
                onChange={(event) =>
                  setOdometerKm(event.target.value === "" ? null : Number(event.target.value))
                }
                className={cn(
                  "border-input bg-background h-10 w-full rounded-md border px-3 py-2 text-base",
                  odometerProblem && "border-destructive",
                )}
              />
              {odometerProblem && (
                <p className="text-body-m text-destructive">{odometerProblem}</p>
              )}
              {odometerMissing && (
                <p className="text-body-m text-destructive" data-elvis-odometer-missing>
                  {ODOMETER_MISSING_TEXT}
                </p>
              )}
            </div>
          </ReadingSection>
        )}

        <ReadingSection title={t("wizard.globalNotes")}>
          <Textarea
            aria-label={t("wizard.globalNotes")}
            value={globalNotes}
            onChange={(event) => setGlobalNotes(event.target.value)}
            placeholder={t("wizard.globalNotesPlaceholder")}
            rows={3}
          />
        </ReadingSection>

        {/* Before signing: what was found, item by item (prod's summary step). */}
        <ReadingSection title={t("wizard.summary")}>
          <div data-demo-target="inspection-summary" className="space-y-l">
            <p className="flex flex-wrap items-center gap-x-m gap-y-xs text-body-m">
              <span className={cn("font-medium", tally.damage > 0 && "text-destructive")}>
                {tally.damage > 0 ? t("wizard.damageDetected") : t("wizard.allGood")}
              </span>
              <span className="text-muted-foreground">
                {t("wizard.summaryItems", { count: items.length })}
                {photoTotal > 0 ? ` · ${t("wizard.photos")} : ${photoTotal}` : ""}
              </span>
            </p>
            {issues.length > 0 ? (
              <div className="space-y-s">
                <h3 className="text-body-s text-muted-foreground">{t("wizard.itemsWithIssues")}</h3>
                <ul className="space-y-xs">
                  {issues.map(({ item, inspection }) => (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-l text-body-m"
                    >
                      <span className="min-w-0 truncate">
                        {item.product.name}
                        {item.unitIdentifier ? (
                          <span className="text-muted-foreground font-data">
                            {" "}
                            {item.unitIdentifier}
                          </span>
                        ) : null}
                      </span>
                      <span className="flex shrink-0 items-center gap-m">
                        {inspection.photos.length > 0 ? (
                          <span
                            className="text-muted-foreground inline-flex items-center gap-xs text-body-s tabular-nums"
                            aria-label={`${t("wizard.photos")} : ${inspection.photos.length}`}
                          >
                            <Camera aria-hidden className="size-3.5" />
                            {inspection.photos.length}
                          </span>
                        ) : null}
                        <Badge
                          size="sm"
                          variant={inspection.condition === "damage" ? "failed" : "expired"}
                        >
                          {t(`conditions.${inspection.condition}`)}
                        </Badge>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </ReadingSection>

        {requireSignature ? (
          <ReadingSection title={t("wizard.signatureTitle")}>
            <p className="text-muted-foreground -mt-s mb-l text-body-s">
              {t("wizard.signatureDescription")}
            </p>
            <SignaturePad value={signature} onChange={setSignature} signerName={customerName} />
          </ReadingSection>
        ) : null}

        {/* The end of the page: what was found, and the button that saves it. */}
        <div className="flex flex-wrap items-center justify-between gap-l edge-t-s border-border pt-xl">
          <p className="text-muted-foreground flex flex-wrap items-center gap-x-m text-body-s">
            <span className="text-success-ink">
              {tally.ok} {t("conditions.ok")}
            </span>
            <span aria-hidden>·</span>
            <span className={cn(tally.wear > 0 && "text-warning-ink")}>
              {tally.wear} {t("conditions.wear")}
            </span>
            <span aria-hidden>·</span>
            <span className={cn(tally.damage > 0 && "text-destructive")}>
              {tally.damage} {t("conditions.damage")}
            </span>
          </p>
          <div className="flex flex-col items-end gap-s">
            {odometerMissing && (
              // Elvis (elvis.6, mobile first): am Handy liegt das Feld weit ueber dem
              // Knopf -- der Hinweis fuehrt mit einem Tipp hin und oeffnet die Zahlentastatur.
              <button
                type="button"
                className="min-h-11 text-body-m font-medium text-destructive underline underline-offset-4"
                data-elvis-odometer-missing-button
                onClick={() => {
                  const field = document.getElementById("inspection-odometer");
                  field?.scrollIntoView({ behavior: "smooth", block: "center" });
                  field?.focus({ preventScroll: true });
                }}
              >
                Kilometerstand eintragen ↑
              </button>
            )}
            {completeButton("inspection-complete")}
          </div>
        </div>
      </div>

      {!readOnly && (
        <RepairDowntimeSuggestionDialog
          open={repairDowntimeSuggestion !== null}
          units={repairDowntimeSuggestion?.units ?? []}
          reservationNumber={reservationNumber}
          reservationLinesOfUnit={reservationLinesOfUnit}
          onDone={finishInspectionFlow}
        />
      )}

      {leaveGuardDialog}
    </div>
  );
}
