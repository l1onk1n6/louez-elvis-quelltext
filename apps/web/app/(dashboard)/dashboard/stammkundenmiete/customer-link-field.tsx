"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy, Share2 } from "lucide-react";

import { Button } from "@louez/ui";

import { canShareLink, copyText, selectFieldText, shareLink } from "@/lib/util.clipboard";

// Kundenlink anzeigen, kopieren, teilen (Selbstmiete, 20.12.2026).
// «Link kopieren» tat auf dem iPhone nichts, ohne Meldung -- Elvis hat darauf
// fuenfzehnmal einen neuen Link erstellt. Jetzt: Kopieren mitten in der Geste,
// sichtbare Rueckmeldung, bei Fehlschlag ist der Link markiert, und auf dem
// Handy gibt es «Teilen» (WhatsApp, SMS, Mail ueber das Teilen-Menue).

type CopyState = "idle" | "copied" | "failed";

export function CustomerLinkField({
  id,
  url,
  title,
  autoCopyState,
  autoCopyAttempt = 0,
}: {
  id: string;
  url: string;
  /** Titel fuer das Teilen-Menue. */
  title: string;
  /** Ergebnis eines Kopierversuchs, der ausserhalb (z. B. in der Liste) lief. */
  autoCopyState?: CopyState;
  /** Zaehler je Versuch, damit auch ein zweites «Kopiert» sichtbar wird. */
  autoCopyAttempt?: number;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [copyState, setCopyState] = useState<CopyState>(autoCopyState ?? "idle");
  const [shareAvailable, setShareAvailable] = useState(false);
  const [shareFailed, setShareFailed] = useState(false);

  // Erst nach dem Einhaengen fragen: auf dem Server gibt es kein navigator.
  useEffect(() => setShareAvailable(canShareLink()), []);
  useEffect(() => {
    if (!autoCopyState || autoCopyState === "idle") return;
    setCopyState(autoCopyState);
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    if (autoCopyState === "failed") selectFieldText(inputRef.current);
    else timeoutRef.current = setTimeout(() => setCopyState("idle"), 4000);
  }, [autoCopyState, autoCopyAttempt, url]);
  useEffect(() => () => {
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
  }, []);

  const copy = () => {
    // copyText synchron in der Geste -- kein await davor.
    void copyText(url).then((copied) => {
      setCopyState(copied ? "copied" : "failed");
      if (!copied) selectFieldText(inputRef.current);
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      if (copied) timeoutRef.current = setTimeout(() => setCopyState("idle"), 4000);
    });
  };

  const share = () => {
    setShareFailed(false);
    void shareLink({ title, url }).then((result) => {
      if (result === "failed") {
        setShareFailed(true);
        selectFieldText(inputRef.current);
      }
    });
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          ref={inputRef}
          id={id}
          readOnly
          value={url}
          onFocus={(event) => selectFieldText(event.currentTarget)}
          onClick={(event) => selectFieldText(event.currentTarget)}
          className="bg-background border-input h-11 min-w-0 flex-1 rounded-md border px-3 text-base sm:text-sm"
        />
        <div className="flex gap-2">
          <Button type="button" variant="outline" className="flex-1 sm:flex-none" onClick={copy}>
            {copyState === "copied" ? <Check data-slot="icon" className="text-success" /> : <Copy data-slot="icon" />}
            {copyState === "copied" ? "Kopiert ✓" : "Link kopieren"}
          </Button>
          {shareAvailable && (
            <Button type="button" variant="outline" className="flex-1 sm:flex-none" onClick={share}>
              <Share2 data-slot="icon" />
              Teilen
            </Button>
          )}
        </div>
      </div>
      <p role="status" aria-live="polite" className="text-sm">
        {copyState === "copied" && "Kundenlink wurde kopiert."}
        {copyState === "failed" && "Kopieren nicht möglich – Link markiert, bitte manuell kopieren."}
        {copyState !== "failed" && shareFailed && "Teilen nicht möglich – Link markiert, bitte manuell kopieren."}
      </p>
    </div>
  );
}
