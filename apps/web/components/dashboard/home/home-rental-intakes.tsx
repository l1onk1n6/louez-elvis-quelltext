import Link from "next/link";

import type { ExtensionConflict } from "@/lib/dashboard/rental-intakes";
import { formatRentalIntakePeriod, type RentalIntakeRow } from "@/lib/dashboard/util.rental-intakes";

/**
 * Elvis (elvis.13, G10a): ueber dem Tagesueberblick der Startseite --
 * (1) dringend: eine Mietverlaengerung kollidiert mit einer bestehenden Buchung,
 * (2) offene Mietanfragen (Schnellmiete/Kundenaufnahme), die noch keine
 * Reservierung sind. Beide nur, wenn es etwas gibt; Texte deutsch wie der ganze
 * Elvis-Ablauf.
 */
export function HomeRentalIntakes({
  intakes,
  conflicts,
}: {
  intakes: RentalIntakeRow[];
  conflicts: ExtensionConflict[];
}) {
  if (intakes.length === 0 && conflicts.length === 0) return null;

  return (
    <div className="mb-xl flex flex-col gap-l sm:mb-xxl" data-elvis="home-rental-intakes">
      {conflicts.length > 0 && (
        <section
          aria-labelledby="extension-conflicts-title"
          className="corner-xl border-2 border-amber-500 bg-amber-500/10 p-m sm:p-l"
          data-elvis="extension-conflicts"
        >
          <h2 className="text-body-l font-heavy text-amber-800 dark:text-amber-300" id="extension-conflicts-title">
            Dringend: Buchungskollision bei Mietverlängerung
          </h2>
          <p className="text-body-m mb-s">
            Der Kunde hat eine Verlängerung abgeschlossen. Die Überschneidung ist intern und wurde dem Kunden nicht
            angezeigt. Ändern Sie bei der bestehenden Buchung das Fahrzeug.
          </p>
          <ul className="flex flex-col gap-s">
            {conflicts.map((item) => (
              <li className="bg-background corner-l text-body-m p-s" key={item.id}>
                <Link className="font-medium underline" href={`/dashboard/reservations/${encodeURIComponent(item.reservationId ?? "")}`}>
                  Verlängerungsreservierung öffnen
                </Link>
                <span className="text-muted-foreground ml-s">
                  Kollidiert mit:
                  {item.activeCollisionIds.map((id) => (
                    <Link className="ml-xs underline" href={`/dashboard/reservations/${encodeURIComponent(id)}`} key={id}>
                      {id}
                    </Link>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {intakes.length > 0 && (
        <section
          aria-labelledby="open-rental-intakes-title"
          className="bg-card shadow-card corner-xl p-m sm:p-l"
          data-elvis="open-rental-intakes"
          data-count={intakes.length}
        >
          <div className="mb-s flex flex-wrap items-center justify-between gap-s">
            <div>
              <h2 className="text-body-l font-heavy" id="open-rental-intakes-title">
                Offene Mietanfragen
              </h2>
              <p className="text-muted-foreground text-body-m">
                Diese Anfragen sind noch keine bestätigten Reservierungen. Weisen Sie zuerst ein Fahrzeug zu.
              </p>
            </div>
            <Link className="text-body-m font-medium underline" href="/dashboard/fast-track">
              Alle Mietanfragen ansehen
            </Link>
          </div>
          <ul className="flex flex-col gap-s">
            {intakes.map((request) => (
              <li
                className="bg-muted/40 corner-l text-body-m flex flex-wrap items-center justify-between gap-s p-s"
                key={request.id}
              >
                <span>
                  <strong>{request.customerName}</strong> · {request.label}
                </span>
                <span className="text-muted-foreground">
                  {request.intakeSubmittedAt ? "Daten eingereicht" : "Daten ausstehend"} ·{" "}
                  {formatRentalIntakePeriod(request.startDate, request.endDate)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
