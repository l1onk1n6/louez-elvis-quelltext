"use client";

import Link from "next/link";

import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { useFormatter } from "next-intl";

import { Button } from "@louez/ui";
import { cn } from "@louez/utils";

import { useStore } from "@/contexts/store-context";
import { buildDayAgenda } from "@/lib/dashboard/util.day-agenda";
import { getLateness } from "@/lib/dashboard/util.lateness";
import { resolveStoreTimezone } from "@/lib/dashboard/util.store-day";
import { getReservationDetailHref } from "@/lib/product-analytics/reservation-analytics";

import type { HomeReservation } from "./home-types";
import { useLatenessText } from "./use-lateness-text";

interface HomeHandoverListProps {
  /** «Heute» oder «Morgen». */
  label: string;
  /** Eigene Überschrift (Morgen); «Heute» steht schon im Kartentitel. */
  showTitle?: boolean;
  departures: HomeReservation[];
  returns: HomeReservation[];
  now: Date;
  /** Text, wenn an dem Tag nichts ansteht. */
  emptyText: string;
  className?: string;
}

/**
 * Elvis (Startseite mobil): Abholungen und Rückgaben eines Tages, eine Zeile je
 * Vorgang: Uhrzeit, Kunde, Fahrzeug und der Knopf «Übergeben» bzw. «Rückgabe
 * bestätigen». Der Knopf führt auf die Buchung, wo dieselben Knöpfe die
 * Übergabe bzw. Rückgabe auslösen (Schalter der Buchungsseite) — keine eigene
 * Aktion, nichts wird hier ausgelöst.
 */
export const HomeHandoverList = ({
  label,
  showTitle = false,
  departures,
  returns,
  now,
  emptyText,
  className,
}: HomeHandoverListProps) => {
  const format = useFormatter();
  const latenessText = useLatenessText();
  const timeZone = resolveStoreTimezone(useStore().timezone);
  const { entries } = buildDayAgenda({ departures, returns, now });

  return (
    <section
      data-home-day={label}
      aria-label={label}
      className={cn("flex min-w-0 flex-col gap-s", className)}
    >
      {showTitle && (
        <h3 className="text-body-m font-heavy">
          {label}
          {entries.length > 0 && (
            <span className="text-muted-foreground ms-s font-regular">{entries.length}</span>
          )}
        </h3>
      )}
      {entries.length === 0 ? (
        <p className="text-muted-foreground text-body-s">{emptyText}</p>
      ) : (
        <ul className="-mx-xs flex flex-col">
          {entries.map((entry) => {
            const { reservation, kind } = entry;
            const isDeparture = kind === "departure";
            const Arrow = isDeparture ? ArrowUpRight : ArrowDownRight;
            const vehicles = reservation.items
              .map((item) => item.product?.name)
              .filter((name): name is string => Boolean(name));
            const href = getReservationDetailHref(
              reservation.id,
              isDeparture ? "home_departure" : "home_return",
            );
            return (
              <li
                key={`${kind}-${reservation.id}`}
                data-home-handover={kind}
                className="flex min-w-0 items-center gap-m border-b px-xs py-s last:border-b-0"
              >
                <span className="flex w-12 shrink-0 flex-col font-data text-body-m font-heavy tabular-nums">
                  {format.dateTime(entry.at, { hour: "2-digit", minute: "2-digit", timeZone })}
                  {reservation.isOverdue && (
                    <span className="text-reservation-rejected-text text-body-s font-heavy">
                      +{latenessText(getLateness(entry.at, now, timeZone))}
                    </span>
                  )}
                </span>
                <Link href={href} className="flex min-w-0 flex-1 flex-col hover:underline">
                  <span className="truncate text-body-m font-heavy">
                    {reservation.customer.firstName} {reservation.customer.lastName}
                  </span>
                  <span className="text-muted-foreground flex min-w-0 items-start gap-xs text-body-s">
                    <Arrow
                      aria-hidden
                      className={cn(
                        "mt-0.5 size-3.5 shrink-0",
                        isDeparture ? "text-success" : "text-primary-ink",
                      )}
                      strokeWidth={2.5}
                    />
                    <span className="sr-only">{isDeparture ? "Abholung" : "Rückgabe"}:</span>
                    {/* Am Handy darf das Fahrzeug auf zwei Zeilen gehen, statt
                        neben dem breiten Knopf zu einem Stummel zu werden. */}
                    <span className="line-clamp-2 min-w-0 break-words">
                      {vehicles[0] ?? "Fahrzeug"}
                      {vehicles.length > 1 ? ` +${vehicles.length - 1}` : ""}
                    </span>
                  </span>
                </Link>
                <Button
                  size="sm"
                  variant={isDeparture ? "default" : "outline"}
                  className="shrink-0"
                  render={<Link href={href} />}
                  data-home-handover-action={kind}
                >
                  {isDeparture ? "Übergeben" : "Rückgabe bestätigen"}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};
