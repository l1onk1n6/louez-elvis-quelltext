"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Camera, Plus, ImageIcon, Trash2 } from "lucide-react";
import { toastManager } from "@louez/ui";
import { cn } from "@louez/utils";
import { Button, MediaLightbox, Spinner } from "@louez/ui";
import { IconTile } from "@louez/ui/components/icon-tile";
import { PhotoGuide } from "@/components/ui/photo-guide";
import { useImageUpload } from "@/hooks/use-image-upload";
import { isDemoPath } from "@/lib/landing-demos/policy";
import { toFileNameForType, ZIELFORMATE } from "@/lib/uploads/downscale-plan";
import { IMAGE_UPLOAD_MIME_TYPES } from "@/lib/uploads/image-upload";

const DEFAULT_PHOTO_ASPECT_RATIO = 4 / 3;

export interface CapturedPhoto {
  id: string;
  key: string;
  url: string;
  thumbnailUrl?: string;
  caption?: string;
  isUploading?: boolean;
}

interface PhotoCaptureProps {
  photos: CapturedPhoto[];
  onPhotosChange: (photos: CapturedPhoto[]) => void;
  maxPhotos?: number;
  disabled?: boolean;
  readOnly?: boolean;
  /** Smaller tiles, for photos inside an item's row. */
  compact?: boolean;
  /**
   * Set by the parent to open the camera or file picker from its own button, in
   * that button's click (the browser only opens a picker on a user gesture).
   */
  pickerRef?: { current: (() => void) | null };
  /** Opens the picker as soon as it shows (the row's camera opened it). */
  openOnMount?: boolean;
  /**
   * Pflichtansichten (elvis inspection-evidence): je fehlende Beschriftung ein
   * eigener Knopf; das Foto traegt die Beschriftung als caption.
   */
  evidenceLabels?: readonly string[];
}

function isImageKey(key: string): boolean {
  return /\.(jpe?g|png|gif|webp)$/i.test(key.split("?")[0] ?? key);
}

/**
 * Generate a unique ID for photos
 */
function generatePhotoId(): string {
  return `photo_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Compress an image file for local preview
 */
async function compressImage(
  file: File,
  // elvis.13 (downscale-plan): lange Kante 1600 px -- Kennzeichen und
  // Tachostand bleiben lesbar; vorher nur die Breite begrenzt (Hochformat nicht).
  maxEdge: number = 1600,
  quality: number = 0.84,
): Promise<File> {
  return new Promise((resolve, reject) => {
    const img = document.createElement("img");
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");

    img.onload = () => {
      URL.revokeObjectURL(img.src);

      let { width, height } = img;

      // Scale down if needed (long edge)
      const longEdge = Math.max(width, height);
      if (longEdge > maxEdge) {
        width = Math.max(1, Math.round((width * maxEdge) / longEdge));
        height = Math.max(1, Math.round((height * maxEdge) / longEdge));
      }

      canvas.width = width;
      canvas.height = height;

      if (ctx) {
        ctx.drawImage(img, 0, 0, width, height);
        // Das kleinste Format, das dieser Browser wirklich kodiert (elvis.13):
        // manche liefern fuer webp still ein PNG zurueck -- das wurde bisher als
        // ".webp" hochgeladen (gemessen 5,8 MB statt rund 300 KB als JPEG).
        // PNG bleibt der letzte Notnagel; Name und Typ folgen dem Inhalt.
        void (async () => {
          let blob: Blob | null = null;
          for (const ziel of ZIELFORMATE) {
            const versuch = await new Promise<Blob | null>((done) =>
              canvas.toBlob(done, ziel, quality),
            );
            if (versuch && versuch.type === ziel) {
              blob = versuch;
              break;
            }
            if (!blob && versuch) blob = versuch;
          }
          if (!blob) {
            reject(new Error("Failed to compress image"));
            return;
          }
          const outputType = blob.type || "image/png";
          resolve(
            new File(
              [blob],
              toFileNameForType(`inspection-${crypto.randomUUID()}`, outputType),
              { type: outputType },
            ),
          );
        })();
      } else {
        reject(new Error("Failed to get canvas context"));
      }
    };

    img.onerror = () => reject(new Error("Failed to load image"));
    img.src = URL.createObjectURL(file);
  });
}

export function PhotoCapture({
  photos,
  onPhotosChange,
  maxPhotos = 10,
  disabled = false,
  readOnly = false,
  compact = false,
  pickerRef,
  openOnMount = false,
  evidenceLabels,
}: PhotoCaptureProps) {
  const t = useTranslations("dashboard.settings.inspection");
  const tCommon = useTranslations("common");
  const inLandingDemo = isDemoPath(usePathname() ?? "");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const captureLabel = useRef<string | null>(null);
  const { uploadImage, deleteImage } = useImageUpload("inspection");
  // The viewer keeps its own copy of the list: deleting a photo closes it, and
  // the closing animation still needs the photo it was showing.
  const [viewer, setViewer] = useState<{ photos: CapturedPhoto[]; index: number } | null>(null);
  const [isViewerOpen, setIsViewerOpen] = useState(false);
  const [aspectRatios, setAspectRatios] = useState<Record<string, number>>({});
  const thumbnailsRef = useRef(new Map<string, HTMLElement>());
  const [isCapturing, setIsCapturing] = useState(false);

  const canAddMore = photos.length < maxPhotos;

  const handleFileSelect = useCallback(
    async (event: React.ChangeEvent<HTMLInputElement>) => {
      if (readOnly) return;
      const files = event.target.files;
      if (!files || files.length === 0) return;

      const remainingSlots = maxPhotos - photos.length;
      const label = captureLabel.current;
      captureLabel.current = null;
      const filesToProcess = Array.from(files).slice(0, label ? 1 : remainingSlots);

      setIsCapturing(true);

      const newPhotos: CapturedPhoto[] = [];

      for (const file of filesToProcess) {
        // Validate file type
        if (!file.type.startsWith("image/")) {
          toastManager.add({ title: t("wizard.photoInvalidType"), type: "error" });
          continue;
        }

        // Validate file size (max 20MB before compression)
        if (file.size > 20 * 1024 * 1024) {
          toastManager.add({ title: t("wizard.photoTooLarge"), type: "error" });
          continue;
        }

        try {
          const compressedFile = await compressImage(file);
          const uploaded = await uploadImage(compressedFile);

          newPhotos.push({
            id: generatePhotoId(),
            key: uploaded.key,
            url: uploaded.url,
            ...(label ? { caption: label } : {}),
            isUploading: false,
          });
        } catch {
          toastManager.add({ title: t("wizard.photoError"), type: "error" });
        }
      }

      if (newPhotos.length > 0) {
        onPhotosChange([...photos, ...newPhotos]);
      }

      setIsCapturing(false);

      // Reset file input
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    },
    [maxPhotos, onPhotosChange, photos, t, uploadImage, readOnly],
  );

  const handleRemovePhoto = useCallback(
    (photoId: string) => {
      if (readOnly) return;
      const photo = photos.find((candidate) => candidate.id === photoId);
      if (photo) {
        void deleteImage(photo.key).catch(() => undefined);
      }
      onPhotosChange(photos.filter((p) => p.id !== photoId));
      setIsViewerOpen(false);
    },
    [deleteImage, onPhotosChange, photos, readOnly],
  );

  const handleTriggerCapture = useCallback(() => {
    if (readOnly) return;
    captureLabel.current = null;
    fileInputRef.current?.click();
  }, [readOnly]);

  const handleTriggerLabeledCapture = (label: string) => {
    if (readOnly) return;
    captureLabel.current = label;
    fileInputRef.current?.click();
  };

  const assignCaption = (photoId: string, caption: string) => {
    if (readOnly) return;
    const next = photos.map((photo) => (photo.id === photoId ? { ...photo, caption } : photo));
    onPhotosChange(next);
    setViewer((current) => (current ? { ...current, photos: next } : current));
  };

  const missingViews = evidenceLabels
    ? evidenceLabels.filter(
        (label) => !photos.some((photo) => photo.caption === label && isImageKey(photo.key)),
      )
    : [];

  useEffect(() => {
    if (!pickerRef) return;
    pickerRef.current = handleTriggerCapture;
    return () => {
      pickerRef.current = null;
    };
  }, [pickerRef, handleTriggerCapture]);

  // Shown by the row's camera: the picker opens with it, in the click's activation.
  const openedOnMount = useRef(false);
  useEffect(() => {
    if (!openOnMount || openedOnMount.current) return;
    openedOnMount.current = true;
    handleTriggerCapture();
  }, [openOnMount, handleTriggerCapture]);

  const resolveViewerSource = useCallback(
    (_index: number, photo: CapturedPhoto) => thumbnailsRef.current.get(photo.id) ?? null,
    [],
  );

  const getViewerAspectRatio = useCallback(
    (photo: CapturedPhoto) => aspectRatios[photo.url] ?? DEFAULT_PHOTO_ASPECT_RATIO,
    [aspectRatios],
  );

  const rememberAspectRatio = (url: string, node: HTMLImageElement) => {
    if (!node.naturalWidth || !node.naturalHeight) return;
    setAspectRatios((current) =>
      current[url] ? current : { ...current, [url]: node.naturalWidth / node.naturalHeight },
    );
  };

  return (
    <div className="space-y-l">
      {/* Pflichtansichten: je fehlende Ansicht ein Knopf */}
      {evidenceLabels && !readOnly ? (
        <div data-evidence-labels="" className="space-y-s">
          <p className="text-body-s text-muted-foreground">
            {missingViews.length > 0
              ? `Pflichtfotos fehlen: ${missingViews.join(", ")}`
              : "Alle Pflichtfotos vorhanden."}
          </p>
          {missingViews.length > 0 ? (
            <div className="flex flex-wrap gap-s">
              {missingViews.map((label) => (
                <Button
                  key={label}
                  type="button"
                  size="sm"
                  variant="outline"
                  data-evidence-label={label}
                  disabled={disabled || isCapturing || !canAddMore}
                  onClick={() => handleTriggerLabeledCapture(label)}
                >
                  <span aria-hidden="true" className="[&_svg]:size-4">
                    <PhotoGuide view={label} />
                  </span>
                  {label}
                </Button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Photo grid */}
      <div
        className={cn(
          "grid gap-m",
          compact ? "grid-cols-4 sm:grid-cols-6" : "grid-cols-3 gap-m sm:grid-cols-4 sm:gap-l",
        )}
      >
        {photos.map((photo, index) => (
          <button
            key={photo.id}
            type="button"
            ref={(node) => {
              if (node) thumbnailsRef.current.set(photo.id, node);
              else thumbnailsRef.current.delete(photo.id);
            }}
            onClick={() => {
              setViewer({ photos, index });
              setIsViewerOpen(true);
            }}
            disabled={photo.isUploading}
            className={cn(
              "group relative aspect-square overflow-hidden corner-l edge-s bg-muted",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2",
              photo.isUploading && "cursor-wait",
            )}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={photo.thumbnailUrl || photo.url}
              alt=""
              onLoad={
                photo.thumbnailUrl
                  ? undefined
                  : (event) => rememberAspectRatio(photo.url, event.currentTarget)
              }
              className="h-full w-full object-cover"
            />

            {photo.caption && evidenceLabels ? (
              <span className="absolute inset-x-0 bottom-0 truncate bg-black/60 px-s text-[10px] text-white">
                {photo.caption}
              </span>
            ) : null}

            {/* Uploading overlay */}
            {photo.isUploading && (
              <div className="absolute inset-0 flex items-center justify-center bg-background/60">
                <Spinner className="h-6 w-6 text-foreground" />
              </div>
            )}

            {/* Hover overlay */}
            {!photo.isUploading && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/0 opacity-0 transition-all group-hover:bg-black/30 group-hover:opacity-100">
                <ImageIcon className="h-6 w-6 text-white" />
              </div>
            )}
          </button>
        ))}

        {/* Add photo button */}
        {canAddMore && (
          <button
            type="button"
            onClick={handleTriggerCapture}
            disabled={readOnly || disabled || isCapturing}
            className={cn(
              "flex aspect-square flex-col items-center justify-center gap-m corner-l edge-m border-dashed",
              "transition-colors hover:border-foreground/30 hover:bg-muted",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2",
              (readOnly || disabled || isCapturing) && "cursor-not-allowed opacity-50",
            )}
          >
            {isCapturing ? (
              <Spinner className="h-6 w-6 text-muted-foreground" />
            ) : (
              <>
                <IconTile size={compact ? "sm" : "lg"} shape="round" tone="neutral">
                  <Plus />
                </IconTile>
                <span className="text-body-s text-muted-foreground">
                  {photos.length}/{maxPhotos}
                </span>
              </>
            )}
          </button>
        )}
      </div>

      {/* Hidden file input */}
      <input
        ref={fileInputRef}
        type="file"
        disabled={readOnly}
        accept={IMAGE_UPLOAD_MIME_TYPES.join(",")}
        capture="environment"
        multiple
        onChange={handleFileSelect}
        className="hidden"
        aria-label={t("wizard.addPhoto")}
      />

      {/* Quick capture button for mobile */}
      {canAddMore && !compact && (
        <Button
          type="button"
          variant="outline"
          onClick={handleTriggerCapture}
          disabled={readOnly || disabled || isCapturing}
          className="w-full sm:hidden"
        >
          <Camera className="mr-m h-4 w-4" />
          {t("wizard.takePhoto")}
        </Button>
      )}

      {/* Photo viewer */}
      {viewer && (
        <MediaLightbox
          // In a landing demo the page around stays live: no focus trap.
          modal={!inLandingDemo}
          items={viewer.photos}
          initialIndex={viewer.index}
          open={isViewerOpen}
          getItemKey={(photo) => photo.id}
          getAspectRatio={getViewerAspectRatio}
          resolveSource={resolveViewerSource}
          onOpenChange={(next) => {
            if (!next) setIsViewerOpen(false);
          }}
          onClosed={() => setViewer(null)}
          labels={{
            dialog: t("wizard.photoPreview"),
            close: tCommon("close"),
            previous: tCommon("previous"),
            next: tCommon("next"),
          }}
          renderItem={({ item }) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={item.url}
              alt=""
              draggable={false}
              onLoad={(event) => rememberAspectRatio(item.url, event.currentTarget)}
              className="h-full w-full object-contain"
            />
          )}
          renderToolbar={({ item }) => (
            <div className="flex flex-wrap items-center gap-s">
              {evidenceLabels && !readOnly && isImageKey(item.key)
                ? evidenceLabels
                    .filter(
                      (label) =>
                        !photos.some(
                          (photo) =>
                            photo.id !== item.id && photo.caption === label && isImageKey(photo.key),
                        ),
                    )
                    .map((label) => (
                      <Button
                        key={label}
                        type="button"
                        size="sm"
                        variant={
                          photos.find((photo) => photo.id === item.id)?.caption === label
                            ? "default"
                            : "outline"
                        }
                        onClick={() => assignCaption(item.id, label)}
                      >
                        {label}
                      </Button>
                    ))
                : null}
              <Button
                variant="destructive"
                disabled={readOnly}
                onClick={() => handleRemovePhoto(item.id)}
                className="gap-m"
              >
                <Trash2 className="h-4 w-4" />
                {t("wizard.deletePhoto")}
              </Button>
            </div>
          )}
        />
      )}
    </div>
  );
}
