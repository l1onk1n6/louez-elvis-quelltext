"use client";

import { useState, useTransition } from "react";
import { Link2, Mail, RotateCcw, XCircle } from "lucide-react";
import { useRouter } from "next/navigation";

import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@louez/ui";

import { CustomerLinkField } from "@/app/(dashboard)/dashboard/stammkundenmiete/customer-link-field";
import { copyText } from "@/lib/util.clipboard";

import { getReturnLinkUrl, revokeReturnLink, sendReturnLink } from "./return-link-actions";

/** Was die Seite ueber den Link weiss (ohne Token), als Text fuer den Client. */
export type ReturnLinkCardState = {
  active: { expiresAt: string; sentAt: string | null; sentTo: string | null } | null;
};

const formatDateTime = (iso: string, timezone: string) =>
  new Date(iso).toLocaleString("de-CH", {
    timeZone: timezone,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

/**
 * Elvis (elvis.19, Stefan 28.12.2026): «Der Kunde sollte seine Rückgabe auch selber machen
 * können … Es kann vorkommen, dass er nicht da ist.» Auf der Buchungsseite einer laufenden
 * Miete: Link senden, kopieren, erneuern, zurueckziehen. Kopieren mitten in der Geste
 * (copyText mit offenem Versprechen, wie die Selbstmiete seit dem 20.12.).
 */
export function ReturnLinkCard({
  reservationId,
  state,
  timezone,
}: {
  reservationId: string;
  state: ReturnLinkCardState;
  timezone: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [copyAttempt, setCopyAttempt] = useState(0);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const active = state.active;

  const send = (renew: boolean) => {
    setMessage(null);
    startTransition(async () => {
      const result = await sendReturnLink(reservationId, { renew });
      if (result.url) setUrl(result.url);
      if ("success" in result) {
        setMessage({ tone: "ok", text: `Rückgabe-Link an ${result.sentTo} gesendet.` });
      } else {
        setMessage({ tone: "error", text: result.error });
      }
      router.refresh();
    });
  };

  const copy = (renew: boolean) => {
    setMessage(null);
    const urlPromise = getReturnLinkUrl(reservationId, { renew }).then((result) => {
      if (!("success" in result)) throw new Error(result.error);
      return result.url;
    });
    // Das offene Versprechen geht sofort an copyText -- sonst verliert Safari die Geste.
    const copied = copyText(urlPromise);
    startTransition(async () => {
      try {
        const resolved = await urlPromise;
        const ok = await copied;
        setUrl(resolved);
        setCopyState(ok ? "copied" : "failed");
        setCopyAttempt((n) => n + 1);
        if (renew) setMessage({ tone: "ok", text: "Neuer Link erstellt; der bisherige gilt nicht mehr." });
        router.refresh();
      } catch (error) {
        setMessage({ tone: "error", text: error instanceof Error ? error.message : "Der Link konnte nicht erstellt werden." });
      }
    });
  };

  const revoke = () => {
    setMessage(null);
    startTransition(async () => {
      const result = await revokeReturnLink(reservationId);
      if ("success" in result) {
        setUrl(null);
        setMessage({ tone: "ok", text: "Der Rückgabe-Link gilt nicht mehr." });
      } else {
        setMessage({ tone: "error", text: result.error });
      }
      router.refresh();
    });
  };

  return (
    <Card data-testid="rueckgabe-link-karte">
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <Link2 className="h-4 w-4" />
          Rückgabe durch Kunde
        </CardTitle>
        <CardDescription>
          Ist bei der Rückgabe niemand vor Ort? Der Kunde bekommt einen Link per E-Mail und erfasst Kilometerstand,
          Fotos, Schäden und Unterschrift selbst. Die Miete wird danach abgeschlossen; die Kaution geben Sie wie gewohnt
          frei.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {active ? (
          <p className="text-sm" data-testid="rueckgabe-link-status">
            Link gültig bis {formatDateTime(active.expiresAt, timezone)}
            {active.sentAt && active.sentTo
              ? ` · gesendet an ${active.sentTo} am ${formatDateTime(active.sentAt, timezone)}`
              : " · noch nicht per E-Mail gesendet"}
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">Noch kein gültiger Rückgabe-Link.</p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={pending} onClick={() => send(false)}>
            <Mail className="mr-2 h-4 w-4" />
            Rückgabe-Link senden
          </Button>
          <Button type="button" variant="outline" disabled={pending} onClick={() => copy(false)}>
            <Link2 className="mr-2 h-4 w-4" />
            Link kopieren
          </Button>
          {active && (
            <>
              <Button type="button" variant="outline" disabled={pending} onClick={() => copy(true)}>
                <RotateCcw className="mr-2 h-4 w-4" />
                Neuen Link erzeugen
              </Button>
              <Button type="button" variant="ghost" disabled={pending} onClick={revoke}>
                <XCircle className="mr-2 h-4 w-4" />
                Link zurückziehen
              </Button>
            </>
          )}
        </div>
        {url && (
          <CustomerLinkField
            id={`rueckgabe-link-${reservationId}`}
            url={url}
            title="Rückgabe erfassen"
            autoCopyState={copyState}
            autoCopyAttempt={copyAttempt}
          />
        )}
        {message && (
          <p
            role="status"
            className={message.tone === "error" ? "text-sm text-destructive" : "text-sm text-muted-foreground"}
          >
            {message.text}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
