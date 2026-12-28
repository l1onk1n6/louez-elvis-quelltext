"use client";

import { useState, useTransition } from "react";

import Link from "next/link";
import { useRouter } from "next/navigation";

import { CheckIcon, SendIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@louez/ui";

import { resendQuote } from "./actions";

interface QuoteRowActionsProps {
  reservationId: string;
  /** Abgelaufen: beide Wege sind dann gleichrangig, sonst ist "neu senden" die Nebensache. */
  expired: boolean;
}

/**
 * Die beiden Wege an einem Angebot: erneut aussenden (die 24 Stunden laufen neu)
 * und von Hand bestaetigen. Beide bleiben auch nach Ablauf offen — so bestellt.
 *
 * v3: die Handbestaetigung fuehrt auf die Buchung; dort bestaetigt der
 * v3-Uebergang («Angebot bestaetigen», use-reservation-transitions) mit Bestand,
 * Vertrag und Bestaetigungsschluessel. Das Dashboard prueft dabei keine Frist
 * (wie elvis.9), also geht es auch nach Ablauf. Hier wird nichts nachgebaut.
 */
export const QuoteRowActions = ({ reservationId, expired }: QuoteRowActionsProps) => {
  const t = useTranslations("dashboard.quotes");
  const router = useRouter();
  const [laeuft, starte] = useTransition();
  const [fehler, setFehler] = useState<string | null>(null);

  const fuehreAus = (arbeit: () => Promise<{ error?: string } | { success: true }>) => {
    setFehler(null);
    starte(async () => {
      const ergebnis = await arbeit();
      if ("error" in ergebnis && ergebnis.error) {
        setFehler(ergebnis.error);
        return;
      }
      router.refresh();
    });
  };

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          size="sm"
          variant={expired ? "default" : "outline"}
          disabled={laeuft}
          onClick={() => fuehreAus(() => resendQuote(reservationId))}
        >
          <SendIcon data-slot="icon" />
          {t("resend")}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={laeuft}
          render={<Link href={`/dashboard/reservations/${reservationId}`} />}
        >
          <CheckIcon data-slot="icon" />
          {t("confirmManually")}
        </Button>
      </div>
      {fehler ? (
        <p role="alert" className="text-xs text-destructive">
          {fehler}
        </p>
      ) : null}
    </div>
  );
};
