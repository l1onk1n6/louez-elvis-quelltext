"use client";

import { useState, type ReactNode } from "react";
import { Download, Loader2 } from "lucide-react";
import { Button } from "@louez/ui";

interface Props { href: string; filename: string; children: ReactNode; size?: "sm" | "default" | "icon-lg"; variant?: "outline" | "ghost"; disabled?: boolean; showIcon?: boolean; className?: string; ariaLabel?: string; }

export function PdfDownloadButton({ href, filename, children, size = "sm", variant = "outline", disabled = false, showIcon = true, className, ariaLabel }: Props) {
  const [pending, setPending] = useState(false);
  const download = async () => {
    if (disabled || pending) return;
    setPending(true);
    try {
      const response = await fetch(href, { credentials: "same-origin" });
      if (!response.ok) throw new Error("PDF download failed");
      const blob = await response.blob();
      if (!blob.type.toLowerCase().startsWith("application/pdf")) throw new Error("Invalid PDF response");
      const disposition = response.headers.get("content-disposition") ?? "";
      const encodedName = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
      const plainName = /filename="?([^";]+)"?/i.exec(disposition)?.[1];
      const responseFilename = encodedName ? decodeURIComponent(encodedName) : plainName;
      const resolvedFilename = responseFilename?.toLowerCase().endsWith(".pdf") ? responseFilename : filename;
      const file = new File([blob], resolvedFilename, { type: "application/pdf" });
      const isMobileDevice =
        /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
        (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
      if (isMobileDevice && navigator.share && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: resolvedFilename });
        return;
      }
      const objectUrl = URL.createObjectURL(blob);
      if (!isMobileDevice) {
        window.open(objectUrl, "_blank", "noopener,noreferrer");
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
        return;
      }
      const link = document.createElement("a");
      link.href = objectUrl; link.download = filename; link.rel = "noopener";
      document.body.appendChild(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      const isMobileDevice = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
      if (!isMobileDevice) {
        window.open(href, "_blank", "noopener,noreferrer");
        return;
      }
      window.alert("Das PDF konnte nicht erstellt oder geladen werden. Bitte versuchen Sie es erneut.");
    } finally { setPending(false); }
  };
  return <Button type="button" size={size} variant={variant} className={className} aria-label={ariaLabel} disabled={disabled || pending} onClick={download}>
    {showIcon ? pending ? <Loader2 data-slot="icon" className="animate-spin" /> : <Download data-slot="icon" /> : null}
    {children}
  </Button>;
}
