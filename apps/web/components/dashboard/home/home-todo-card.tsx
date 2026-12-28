import Link from "next/link";

import { Check } from "lucide-react";

import { cn } from "@louez/utils";

import { DashboardSectionCard } from "@/components/dashboard/shared/dashboard-section-card";

/**
 * Elvis (Startseite mobil): die Reservierungsliste, gefiltert wie ihre eigenen
 * Filter es tun (reservations-list-query.ts). Die Zahlen kommen aus denselben
 * Abfragen wie die Liste (store-metrics: overdue*Sql, pendingReservationSql;
 * Liste: payment=unpaid), damit Kachel und Liste nie auseinanderlaufen.
 */
const TODO_HREFS = {
  overdueReturns: "/dashboard/reservations?period=overdue&operation=return&source=home_todo",
  overdueDepartures: "/dashboard/reservations?period=overdue&operation=departure&source=home_todo",
  pending: "/dashboard/reservations?status=pending&source=home_todo",
  unpaid: "/dashboard/reservations?payment=unpaid&source=home_todo",
} as const;

export interface HomeTodoCounts {
  overdueReturns: number;
  overdueDepartures: number;
  pending: number;
  /** null: nicht lesbar (Rechte), die Kachel faellt weg. */
  unpaid: number | null;
}

type Tone = "danger" | "warning" | "neutral";

/**
 * Elvis (Startseite mobil): «Zu tun» zuoberst. Vier grosse, antippbare Zaehler,
 * jeder fuehrt auf die gefilterte Reservierungsliste. Ist nichts offen, nur
 * «Alles erledigt ✓». Texte deutsch, Schweizer Schreibweise, wie der ganze
 * Elvis-Ablauf.
 */
export const HomeTodoCard = ({ counts }: { counts: HomeTodoCounts }) => {
  const tiles: Array<{ key: keyof typeof TODO_HREFS; count: number; label: string; tone: Tone }> = [
    {
      key: "overdueReturns",
      count: counts.overdueReturns,
      label: counts.overdueReturns === 1 ? "Rückgabe verspätet" : "Rückgaben verspätet",
      tone: "danger",
    },
    {
      key: "overdueDepartures",
      count: counts.overdueDepartures,
      label: counts.overdueDepartures === 1 ? "Übergabe zu bestätigen" : "Übergaben zu bestätigen",
      tone: "warning",
    },
    {
      key: "pending",
      count: counts.pending,
      label: counts.pending === 1 ? "Offene Anfrage" : "Offene Anfragen",
      tone: "warning",
    },
    ...(counts.unpaid === null
      ? []
      : [
          {
            key: "unpaid" as const,
            count: counts.unpaid,
            label: counts.unpaid === 1 ? "Buchung unbezahlt" : "Buchungen unbezahlt",
            tone: "neutral" as Tone,
          },
        ]),
  ];
  const open = tiles.filter((tile) => tile.count > 0);

  return (
    <DashboardSectionCard density="compact" title="Zu tun" contentClassName="flex flex-col">
      {open.length === 0 ? (
        <p
          data-home-todo-done
          className="text-reservation-confirmed-text flex items-center gap-m py-s text-body-l font-heavy"
        >
          <span
            aria-hidden
            className="bg-success/12 flex size-8 items-center justify-center corner-full"
          >
            <Check className="size-4" strokeWidth={3} />
          </span>
          Alles erledigt ✓
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-m @min-[40rem]/home:grid-cols-4">
          {tiles.map((tile) => {
            const isOpen = tile.count > 0;
            return (
              <Link
                key={tile.key}
                href={TODO_HREFS[tile.key]}
                data-home-todo={tile.key}
                className={cn(
                  "flex min-h-24 min-w-0 flex-col justify-between gap-xs corner-l border p-m",
                  "transition-colors focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none",
                  !isOpen && "bg-muted/40 text-muted-foreground hover:bg-muted border-transparent",
                  isOpen &&
                    tile.tone === "danger" &&
                    "border-destructive/40 bg-destructive/10 text-destructive hover:bg-destructive/15",
                  isOpen &&
                    tile.tone === "warning" &&
                    "border-amber-500/40 bg-amber-500/10 text-amber-800 hover:bg-amber-500/15 dark:text-amber-300",
                  isOpen &&
                    tile.tone === "neutral" &&
                    "bg-accent/60 text-foreground hover:bg-accent",
                )}
              >
                <span className="font-data text-[2.25rem] leading-none font-heavy tabular-nums">
                  {tile.count}
                </span>
                <span className="text-body-s leading-snug font-heavy break-words">
                  {tile.label}
                </span>
              </Link>
            );
          })}
        </div>
      )}
    </DashboardSectionCard>
  );
};
