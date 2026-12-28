"use client";

import { useEffect, useId, useRef, useState, type ComponentProps } from "react";
import { Camera, Car, CarFront, Check, Gauge, IdCard, CreditCard } from "lucide-react";

type Props = Omit<ComponentProps<"input">, "type" | "className" | "id"> & {
  label: string;
  view?: string;
  previewAlt?: string;
};

export function PhotoGuide({ view }: { view: string }) {
  const icon = "size-9";
  if (view === "licenseFront") return <IdCard className={icon} />;
  if (view === "licenseBack") return <CreditCard className={icon} />;
  if (view === "Tachostand" || view === "Betriebsstundenanzeige") return <Gauge className={icon} />;
  if (view === "Fahrzeug von vorne") return <CarFront className={icon} />;
  if (view === "Heck") {
    return <span className="relative"><CarFront className={icon} /><span className="absolute top-[59%] left-[17%] size-1 rounded-full bg-red-600" /><span className="absolute top-[59%] right-[17%] size-1 rounded-full bg-red-600" /></span>;
  }
  if (view === "Fahrerseite" || view === "Beifahrerseite") {
    return <Car className={view === "Fahrerseite" ? icon + " -scale-x-100" : icon} />;
  }
  return <Camera className={icon} />;
}

export function PhotoGuideInput({ label, view, previewAlt, onChange, ...props }: Props) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  function open(camera: boolean) {
    if (!input.current) return;
    if (camera) input.current.setAttribute("capture", "environment");
    else input.current.removeAttribute("capture");
    input.current.click();
  }

  return (
    <div className="overflow-hidden rounded-xl border bg-background focus-within:ring-2 focus-within:ring-primary">
      <input
        {...props}
        id={id}
        ref={input}
        type="file"
        aria-label={label}
        className="sr-only"
        tabIndex={-1}
        onChange={(event) => {
          const next = event.currentTarget.files?.[0] ?? null;
          if (next !== file) setPreview(null);
          setFile(next);
          onChange?.(event);
        }}
      />
      <button type="button" disabled={props.disabled} onClick={() => open(false)} className="flex min-h-24 w-full items-center gap-3 p-3 text-left hover:bg-muted focus-visible:outline-2">
        <span aria-hidden="true" className="flex h-16 w-20 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-muted-foreground">
          {preview ? <img src={preview} alt="" className="h-full w-full object-cover" /> : <PhotoGuide view={view ?? label} />}
        </span>
        <span className="min-w-0">
          <span className="block text-sm font-semibold">{label}</span>
          {file
            ? <span role="status" className="mt-1 flex items-center gap-1 text-xs text-muted-foreground"><Check className="size-4" aria-hidden="true" />{previewAlt ?? "Foto ausgewählt"}</span>
            : <span className="mt-1 block text-xs text-muted-foreground">Datei auswählen</span>}
        </span>
      </button>
      <button type="button" disabled={props.disabled} onClick={() => open(true)} className="flex min-h-11 w-full items-center justify-center gap-2 border-t px-3 text-sm hover:bg-muted focus-visible:outline-2">
        <Camera className="size-4" aria-hidden="true" /> Foto aufnehmen
      </button>
      {file && (
        <button type="button" disabled={props.disabled} className="min-h-11 w-full border-t px-3 text-sm hover:bg-muted"
          onClick={() => {
            if (input.current) input.current.value = "";
            setPreview(null);
            setFile(null);
          }}>
          Foto entfernen
        </button>
      )}
    </div>
  );
}
