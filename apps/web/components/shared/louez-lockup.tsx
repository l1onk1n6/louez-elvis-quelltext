import { cn } from "@/lib/utils";

/**
 * The brand lockup: the symbol and the word, in ink, on one 28px line. The
 * login page wears it at the column's top left, the sidebar at its head.
 * `wordmarkClassName` lets a container drop the word (the sidebar's rail keeps
 * the mark alone); `markClassName` resizes the mark there.
 *
 * Elvis: zeigt die Marke des Vermieters (Elvis Vermietung) statt des
 * Louez-Logos -- Entscheid Stefan 21.12.2026, Punkt 12. Name der Komponente
 * bleibt, damit alle v3-Aufrufer (Anmeldung, Seitenleiste, Einrichtung,
 * Passwort) ohne Aenderung die Elvis-Marke tragen.
 */
export function LouezLockup({
  className,
  markClassName,
  wordmarkClassName,
}: {
  className?: string;
  markClassName?: string;
  wordmarkClassName?: string;
}) {
  return (
    <div
      role="img"
      aria-label="Elvis Vermietung"
      className={cn("flex h-7 shrink-0 items-center gap-m", className)}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- statisches Symbol aus public/ */}
      <img
        src="/icons/elvis-verwaltung-192.png"
        alt=""
        width={28}
        height={28}
        className={cn("size-7 rounded-md", markClassName)}
      />
      <span className={cn("text-lg font-semibold leading-none tracking-tight", wordmarkClassName)}>
        Elvis Vermietung
      </span>
    </div>
  );
}
