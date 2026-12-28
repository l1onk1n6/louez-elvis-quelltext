"use client";

import Link from "next/link";

import { ChevronRight } from "lucide-react";

import { cn } from "@louez/utils";

import { useFormatMoney } from "@/hooks/use-format-money";

import type { StoreMetrics } from "./home-types";

/**
 * Elvis (Startseite mobil): die Zahlen des Monats als schlichte Zeile ganz
 * unten, ohne Verlaufslinien. Antippen öffnet die Statistik (dieselbe Seite wie
 * der Menüpunkt). Zahlen wie bisher aus getHomeMetrics.
 */
export const HomeMonthLine = ({
  metrics,
  className,
}: {
  metrics: StoreMetrics;
  className?: string;
}) => {
  const formatMoney = useFormatMoney();
  const figures = [
    { key: "revenue", label: "Einnahmen", value: formatMoney(metrics.monthlyRevenue) },
    { key: "reservations", label: "Buchungen", value: String(metrics.reservationsThisMonth) },
    { key: "customers", label: "Neue Kunden", value: String(metrics.newCustomersThisMonth) },
  ];

  return (
    <Link
      href="/dashboard/analytics/sales"
      data-home-month-line
      className={cn(
        "group flex min-w-0 items-center gap-m corner-l border bg-card px-l py-m",
        "hover:bg-muted transition-colors",
        "focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none",
        className,
      )}
    >
      <span className="flex min-w-0 flex-1 flex-col gap-xs">
        <span className="text-muted-foreground text-body-s font-heavy">Diesen Monat</span>
        {/* Der Betrag wird nie gekuerzt: er nimmt sich, was er braucht, die
            beiden Zaehler teilen sich den Rest. */}
        <span className="grid grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)] gap-l">
          {figures.map((figure) => (
            <span key={figure.key} data-home-month-figure className="flex min-w-0 flex-col">
              <span
                className={cn(
                  "font-data text-body-m font-heavy tabular-nums",
                  figure.key === "revenue" ? "whitespace-nowrap" : "truncate",
                )}
              >
                {figure.value}
              </span>
              <span className="text-muted-foreground truncate text-body-s">{figure.label}</span>
            </span>
          ))}
        </span>
      </span>
      <ChevronRight
        aria-hidden
        className="text-muted-foreground group-hover:text-foreground size-5 shrink-0"
      />
    </Link>
  );
};
