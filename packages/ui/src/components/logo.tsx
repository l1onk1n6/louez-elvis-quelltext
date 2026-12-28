import { cn } from "@louez/utils";

/*
 * Elvis: Marke des Vermieters statt des Louez-Logos (Entscheid Stefan 21.12.2026,
 * Punkt 12 -- «Ueberall wo Louez-Logo ist»). Beide Komponenten behalten ihre
 * Namen und Masse, damit jede v3-Stelle (Seitenleiste, Willkommensfenster,
 * Kacheln, OAuth, Rechtstexte, Mehrfachladen) ohne Aenderung die Elvis-Marke
 * zeigt. Schrift: die der Umgebung (currentColor), kein eingebetteter Font.
 */

interface LogoProps {
  className?: string;
  width?: number;
  height?: number;
}

export function Logo({ className, width = 150, height = 21 }: LogoProps) {
  return (
    <svg
      width={width}
      height={height}
      viewBox="0 0 150 21"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="Elvis Vermietung"
      className={cn("text-foreground", className)}
    >
      <text
        x="0"
        y="16"
        fill="currentColor"
        fontFamily="inherit"
        fontSize="16"
        fontWeight="600"
        letterSpacing="-0.2"
      >
        Elvis Vermietung
      </text>
    </svg>
  );
}

export function LogoIcon({ className, size = 32 }: { className?: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="Elvis Vermietung"
      className={className}
    >
      <rect width="32" height="32" rx="8" fill="#1f2937" />
      <text
        x="16"
        y="22.5"
        textAnchor="middle"
        fill="#ffffff"
        fontFamily="inherit"
        fontSize="18"
        fontWeight="700"
      >
        E
      </text>
    </svg>
  );
}
