"use client";

import { useEffect, useState } from "react";

import { cn } from "@louez/utils";

import {
  computeLateReturn,
  formatLateReturnNotice,
  type LateReturnProduct,
} from "@/lib/reservations/late-return";

export type LateReturnPreview = {
  /** Gebuchtes Ende (ISO). */
  bookedEnd: string;
  /** Frueheste moegliche Rueckgabe: Abholung, sonst Mietbeginn (ISO). */
  earliest: string;
  items: Array<{ quantity: number; product: LateReturnProduct | null }>;
  dailyMileageAllowanceKm: number;
  timezone: string;
  currency: string;
};

/** «2026-12-24T21:40» im Browser-Zeitraum, fuer <input type="datetime-local">. */
const toLocalInput = (date: Date) => {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

/**
 * Elvis (elvis.17): vor dem Bestaetigen der Rueckgabe sichtbar, was die echte Rueckgabezeit
 * kostet -- «Verspätet zurück: N Tage à CHF X = CHF Y», «innerhalb der Kulanz» oder
 * «rechtzeitig». Dieselbe Rechnung wie der Server (lib/reservations/late-return). Wurde das
 * Fahrzeug frueher abgestellt, als das Protokoll abgeschlossen wird, laesst sich die echte
 * Zeit eintragen; der Server prueft sie (zwischen Abholung und jetzt).
 */
export function LateReturnNotice({
  preview,
  actualReturnAt,
  onActualReturnAtChange,
}: {
  preview: LateReturnPreview;
  actualReturnAt: string | null;
  onActualReturnAtChange: (value: string | null) => void;
}) {
  const [now, setNow] = useState(() => new Date());
  const [editing, setEditing] = useState(actualReturnAt !== null);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const actual = actualReturnAt ? new Date(actualReturnAt) : now;
  const result = computeLateReturn({
    bookedEnd: new Date(preview.bookedEnd),
    actualReturn: actual,
    items: preview.items,
    dailyMileageAllowanceKm: preview.dailyMileageAllowanceKm,
    timezone: preview.timezone,
  });
  const when = new Intl.DateTimeFormat("de-CH", {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: preview.timezone,
  });
  const late = result.lateDays > 0;

  return (
    <div className="space-y-s" data-elvis-late-return="">
      <p
        className={cn(
          "rounded-md border-2 px-m py-s text-body-m font-heavy",
          late ? "border-destructive text-destructive" : "border-primary",
        )}
        data-elvis-late-return-text=""
        // Die Zeit laeuft: Server- und Browserdarstellung koennen eine Minute auseinander liegen.
        suppressHydrationWarning
        data-late-days={result.lateDays}
        data-late-amount={result.amount.toFixed(2)}
      >
        {formatLateReturnNotice(result, preview.currency)}
      </p>
      <p className="text-body-m text-muted-foreground" suppressHydrationWarning>
        Gebuchtes Ende: {when.format(new Date(preview.bookedEnd))} · Rückgabe:{" "}
        {actualReturnAt ? when.format(actual) : `jetzt (${when.format(now)})`}
        {late && result.extraAllowanceKm > 0
          ? ` · Freikilometer +${result.extraAllowanceKm.toLocaleString("de-CH")} km`
          : ""}
      </p>
      {late && (
        <p className="text-body-s text-muted-foreground">
          Ab 1 Stunde nach Mietende zählt jeder angefangene Tag zum Tagespreis. Der Betrag kommt als
          offene Nachbelastung auf die Zusatzrechnung.
        </p>
      )}
      {editing ? (
        <div className="space-y-xs">
          <label htmlFor="inspection-actual-return" className="text-body-m font-medium">
            Tatsächliche Rückgabezeit
          </label>
          <input
            id="inspection-actual-return"
            type="datetime-local"
            min={toLocalInput(new Date(preview.earliest))}
            max={toLocalInput(now)}
            value={actualReturnAt ? toLocalInput(new Date(actualReturnAt)) : toLocalInput(now)}
            onChange={(event) => {
              const value = event.target.value ? new Date(event.target.value) : null;
              onActualReturnAtChange(
                value && Number.isFinite(value.getTime()) ? value.toISOString() : null,
              );
            }}
            className="border-input bg-background h-10 w-full rounded-md border px-3 py-2 text-base"
          />
          <button
            type="button"
            className="min-h-11 text-body-m font-medium underline underline-offset-4"
            onClick={() => {
              setEditing(false);
              onActualReturnAtChange(null);
            }}
          >
            Jetzt als Rückgabezeit verwenden
          </button>
        </div>
      ) : (
        <button
          type="button"
          className="min-h-11 text-body-m font-medium underline underline-offset-4"
          data-elvis-late-return-edit=""
          onClick={() => setEditing(true)}
        >
          Fahrzeug früher abgestellt? Rückgabezeit ändern
        </button>
      )}
    </div>
  );
}
