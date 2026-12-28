"use client";

import { useRef, useState, useTransition } from "react";

import { PhotoGuideInput } from "@/components/ui/photo-guide";
import { useMyLocation } from "@/hooks/use-my-location";
import { ADDITIONAL_INSPECTION_PHOTO_LABEL } from "@/lib/reservations/inspection-evidence";

/**
 * Das Rueckgabeprotokoll, das der Kunde ohne Anmeldung ausfuellt: Rueckgabeort (mit
 * Standortfreigabe), Kilometer- oder Betriebsstundenstand, Pflichtfotos, Zustand und
 * Unterschrift. Bis elvis.18 stand es nur im Selbstmiete-Panel (active-panel.tsx); seit
 * elvis.19 nutzt es auch die Rueckgabe per Link -- mit einem Abschnitt je Position.
 * Die Fotos werden vor der Uebertragung auf 1920 px verkleinert (JPEG 0.76).
 */

export type CustomerReturnFormSection = {
  key: string;
  /** Ueberschrift des Abschnitts; ohne (Selbstmiete, ein Fahrzeug) erscheint keine. */
  title?: string;
  kind: "vehicle" | "metered" | "accessory";
  photoLabels: readonly string[];
  allowsAdditionalPhotos: boolean;
};

export type CustomerReturnFormPayload = {
  odometerKm?: number;
  returnAddress: string;
  returnLatitude: number | null;
  returnLongitude: number | null;
  signature: string;
  damage: "none" | "documented";
  damageDescription: string;
  sections: Array<{ key: string; operatingHours?: number; photos: { caption: string; dataUrl: string }[] }>;
};

const MAX_TOTAL_DATA_URL_LENGTH = 18_000_000;

const downscale = async (file: File) => {
  const raw = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => (typeof r.result === "string" ? resolve(r.result) : reject());
    r.onerror = () => reject();
    r.readAsDataURL(file);
  });
  const image = new Image();
  image.src = raw;
  await image.decode();
  const scale = Math.min(1, 1920 / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas");
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.76);
};

export function CustomerReturnForm({
  sections,
  requiresOdometer,
  onSubmit,
  onSuccess,
  submitLabel = "Rückgabe abschliessen",
}: {
  sections: readonly CustomerReturnFormSection[];
  requiresOdometer: boolean;
  /** Gibt den Fehlertext oder die Erfolgsmeldung zurueck. */
  onSubmit: (payload: CustomerReturnFormPayload) => Promise<{ error: string } | { message: string }>;
  onSuccess?: () => void;
  submitLabel?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [signed, setSigned] = useState(false);
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState("");
  const [returnAddress, setReturnAddress] = useState("");
  const [returnLatitude, setReturnLatitude] = useState<number | null>(null);
  const [returnLongitude, setReturnLongitude] = useState<number | null>(null);
  const { isLocating, permission, locate } = useMyLocation();

  const pos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) * e.currentTarget.width) / r.width,
      y: ((e.clientY - r.top) * e.currentTarget.height) / r.height,
    };
  };
  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    drawing.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = pos(e);
    const c = e.currentTarget.getContext("2d");
    c?.beginPath();
    c?.moveTo(p.x, p.y);
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return;
    const c = e.currentTarget.getContext("2d");
    if (!c) return;
    const p = pos(e);
    c.lineWidth = 4;
    c.lineCap = "round";
    c.strokeStyle = "#111";
    c.lineTo(p.x, p.y);
    c.stroke();
    setSigned(true);
  };
  const clear = () => {
    const c = canvas.current;
    if (c) c.getContext("2d")?.clearRect(0, 0, c.width, c.height);
    setSigned(false);
  };

  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setMessage("");
    const formElement = e.currentTarget;
    const form = new FormData(formElement);
    const files = Array.from(formElement.querySelectorAll<HTMLInputElement>("input[data-return-label]"));
    if (!returnAddress.trim()) {
      setMessage("Bitte geben Sie den tatsächlichen Rückgabeort an.");
      return;
    }
    if (!signed) {
      setMessage("Bitte unterschreiben Sie das Rückgabeprotokoll.");
      return;
    }
    if (files.some((f) => f.required && !f.files?.[0])) {
      setMessage("Bitte laden Sie die erforderlichen Rückgabefotos hoch.");
      return;
    }
    startTransition(async () => {
      try {
        const bySection = new Map<string, { caption: string; dataUrl: string }[]>(
          sections.map((section) => [section.key, []]),
        );
        let total = 0;
        for (const file of files) {
          const list = bySection.get(file.dataset.returnSection ?? "");
          if (!list) continue;
          for (const selected of Array.from(file.files ?? [])) {
            const dataUrl = await downscale(selected);
            total += dataUrl.length;
            list.push({ caption: file.dataset.returnLabel!, dataUrl });
          }
        }
        if (total > MAX_TOTAL_DATA_URL_LENGTH) {
          setMessage(
            "Die Fotos sind auch nach der automatischen Verkleinerung zusammen zu gross. Bitte verwenden Sie andere Aufnahmen.",
          );
          return;
        }
        const result = await onSubmit({
          odometerKm: requiresOdometer ? Number(form.get("odometerKm")) : undefined,
          returnAddress: returnAddress.trim(),
          returnLatitude,
          returnLongitude,
          signature: canvas.current?.toDataURL("image/png") ?? "",
          damage: form.get("damage") === "documented" ? "documented" : "none",
          damageDescription: String(form.get("damageDescription") ?? ""),
          sections: sections.map((section) => ({
            key: section.key,
            ...(section.kind === "metered"
              ? { operatingHours: Number(form.get(`operatingHours:${section.key}`)) }
              : {}),
            photos: bySection.get(section.key) ?? [],
          })),
        });
        if ("error" in result) {
          setMessage(result.error);
          return;
        }
        setMessage(result.message);
        onSuccess?.();
      } catch {
        setMessage("Die Rückgabefotos konnten nicht verarbeitet oder übertragen werden.");
      }
    });
  };

  return (
    <>
      <form onSubmit={submit} className="space-y-4 rounded-xl border p-5" data-testid="kunden-rueckgabe-formular">
        <h2 className="text-lg font-semibold">Rückgabeprotokoll</h2>
        <div className="space-y-2">
          <label className="block space-y-1 text-sm">
            Tatsächlicher Rückgabeort
            <input
              required
              value={returnAddress}
              onChange={(event) => {
                setReturnAddress(event.target.value);
                setReturnLatitude(null);
                setReturnLongitude(null);
              }}
              maxLength={500}
              placeholder="Strasse, Hausnummer, PLZ und Ort"
              className="bg-background border-input h-11 w-full rounded-md border px-3"
            />
          </label>
          {permission !== "denied" && permission !== "unsupported" && (
            <button
              type="button"
              disabled={isLocating}
              onClick={() =>
                locate((found) => {
                  if (found.address) {
                    setReturnAddress(found.address);
                    setReturnLatitude(found.latitude);
                    setReturnLongitude(found.longitude);
                  }
                })
              }
              className="rounded-md border px-3 py-2 text-sm disabled:opacity-60"
            >
              {isLocating ? "Standort wird ermittelt …" : "Aktuellen Standort übernehmen"}
            </button>
          )}
          {(permission === "denied" || permission === "unsupported") && (
            <p className="text-sm text-amber-700">
              Die Standortfreigabe ist nicht verfügbar. Bitte geben Sie die Rückgabeadresse manuell ein.
            </p>
          )}
        </div>
        {requiresOdometer && (
          <label className="block space-y-1 text-sm">
            Kilometerstand bei Rückgabe
            <input
              name="odometerKm"
              type="number"
              min="0"
              step="1"
              required
              className="bg-background border-input h-11 w-full rounded-md border px-3"
            />
          </label>
        )}
        {sections.map((section) => (
          <div key={section.key} className="space-y-3" data-return-section-block={section.key}>
            {section.title && <h3 className="font-medium">{section.title}</h3>}
            {section.kind === "metered" && (
              <label className="block space-y-1 text-sm">
                Betriebsstundenstand bei Rückgabe (h)
                <input
                  name={`operatingHours:${section.key}`}
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  className="bg-background border-input h-11 w-full rounded-md border px-3"
                />
              </label>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              {section.photoLabels.map((label) => (
                <PhotoGuideInput
                  key={label}
                  label={label}
                  data-return-label={label}
                  data-return-section={section.key}
                  accept="image/*"
                  required
                  disabled={pending}
                />
              ))}
              {section.allowsAdditionalPhotos && (
                <label className="space-y-1 text-sm">
                  Weitere Fotos (optional)
                  <input
                    data-return-label={ADDITIONAL_INSPECTION_PHOTO_LABEL}
                    data-return-section={section.key}
                    type="file"
                    accept="image/*"
                    multiple
                  />
                </label>
              )}
            </div>
          </div>
        ))}
        <p className="text-sm text-muted-foreground">
          Auch hochauflösende Smartphone-Fotos werden vor der Übertragung automatisch verkleinert.
        </p>
        <fieldset className="space-y-2">
          <legend className="font-medium">Rückgabezustand</legend>
          <label className="flex gap-2">
            <input type="radio" name="damage" value="none" defaultChecked /> Keine Schäden vorhanden
          </label>
          <label className="flex gap-2">
            <input type="radio" name="damage" value="documented" /> Schäden fotografiert und beschrieben
          </label>
          <textarea
            name="damageDescription"
            maxLength={2000}
            placeholder="Schäden beschreiben, falls vorhanden"
            className="bg-background border-input min-h-20 w-full rounded-md border p-3"
          />
        </fieldset>
        <div>
          <p className="mb-2 text-sm">Unterschrift</p>
          <canvas
            ref={canvas}
            width={1000}
            height={280}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={() => (drawing.current = false)}
            onPointerCancel={() => (drawing.current = false)}
            className="h-36 w-full touch-none rounded-lg border bg-white"
          />
          <button type="button" className="mt-2 text-sm underline" onClick={clear}>
            Unterschrift löschen
          </button>
        </div>
        <button disabled={pending} className="rounded-md bg-primary px-5 py-3 text-primary-foreground">
          {pending ? "Wird gespeichert …" : submitLabel}
        </button>
      </form>
      {message && (
        <p role="status" className="rounded-lg bg-muted p-3 text-sm">
          {message}
        </p>
      )}
    </>
  );
}
