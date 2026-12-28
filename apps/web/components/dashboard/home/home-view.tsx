import type { ReactNode } from "react";

import type { FirstDayPath } from "@/lib/dashboard/util.first-day-path";
import type { PaymentsSetupState } from "@/lib/dashboard/util.payments-setup";
import type { TimeOfDay } from "@/lib/dashboard/util.store-day";

import { HomeMonthLine } from "./home-month-line";
import { HomeOffersRow } from "./home-offers-row";
import { HomeTodoCard } from "./home-todo-card";
import type {
  HomeCalendarDay,
  HomeNextActivity,
  HomeReservation,
  OverdueHomeReservation,
  PendingHomeReservation,
  StoreMetrics,
  StoreState,
} from "./home-types";
import { PendingRequestsCard } from "./pending-requests-card";
import { TodayCard } from "./today-card";

export interface HomeViewProps {
  firstName: string;
  timeOfDay: TimeOfDay;
  storeState: StoreState;
  metrics: StoreMetrics;
  storeSlug: string;
  /** The store's favicon or logo, beside its address; a globe without one. */
  storeIconUrl: string | null;
  /** Requests are the owner's work here; otherwise "Aujourd'hui" takes the width. */
  showRequests: boolean;
  pending: PendingHomeReservation[];
  /** Requests whose start has already passed, summed up in one line. */
  pastPendingCount: number;
  departures: HomeReservation[];
  returns: HomeReservation[];
  /** Elvis (Startseite mobil): «Morgen» unter «Heute». */
  tomorrowDepartures: HomeReservation[];
  tomorrowReturns: HomeReservation[];
  /** Elvis (Startseite mobil): Buchungen mit offener Miete; null = nicht lesbar. */
  unpaidCount: number | null;
  /** A hand-over or a return was recorded today. */
  hasHandledToday: boolean;
  /** The oldest of what previous days left behind, per kind. */
  overdue: OverdueHomeReservation[];
  /** Today and the six days after it, always seven days. */
  week: HomeCalendarDay[];
  /** For a day with nothing planned: the next one that has something. */
  nextActivity: HomeNextActivity | null;
  /** A new store's way to its first request; null once it has activity. */
  firstDay: FirstDayPath | null;
  /** Online payment chosen at onboarding, Stripe not charging yet. */
  paymentsSetup: PaymentsSetupState | null;
  isFromReeent: boolean;
  /**
   * The home's next steps, two at most or a featured one alone (`HomeNextStep`, chosen by
   * `pickHomeNextSteps`): reeent's payments, the first product, the AI
   * assistant, the test reservation, a plan offer, "Se faire connaître" or
   * the reeent launch seats.
   */
  nextStep: ReactNode;
  /** Start of the store's today and "now", both server-side. */
  today: Date;
  now: Date;
  /** The store has several places: the agenda says where each row happens. */
  showPlaces: boolean;
  /** The store marks reservations prepared: today's departures say which are. */
  showPreparation: boolean;
}

/**
 * The home, from data to markup and nothing else: the dashboard page loads
 * the data and renders this.
 */
export const HomeView = ({
  storeState,
  metrics,
  storeSlug,
  showRequests,
  pending,
  pastPendingCount,
  departures,
  returns,
  tomorrowDepartures,
  tomorrowReturns,
  unpaidCount,
  hasHandledToday,
  overdue,
  week,
  nextActivity,
  firstDay,
  paymentsSetup,
  isFromReeent,
  nextStep,
  today,
  now,
  showPlaces,
  showPreparation,
}: HomeViewProps) => {
  const isNew = storeState === "virgin" || storeState === "building";

  // Elvis (Startseite mobil, 24.12.2026): eine Spalte, Handy zuerst. Von oben:
  // «Zu tun», «Heute» (mit «Morgen» und der Wochenleiste), die naechsten
  // Schritte, die Zahlen des Monats als Zeile. Begruessung und Webseiten-Chip
  // sind weg (die Webseite steht im Menue). Die Anfragen-Karte bleibt nur fuer
  // den Weg zur ersten Anfrage eines neuen Ladens; sonst fuehrt «Offene
  // Anfragen» in «Zu tun» auf die Liste. Unten Platz fuer den runden «+»-Knopf.
  return (
    <div className="@container/home max-md:pb-16">
      <div data-home-stack className="mx-auto flex w-full max-w-4xl flex-col gap-xl">
        {!isNew && (
          <HomeTodoCard
            counts={{
              overdueReturns: metrics.overdueReturns,
              overdueDepartures: metrics.overdueDepartures,
              pending: metrics.pendingReservations,
              unpaid: unpaidCount,
            }}
          />
        )}

        {showRequests && firstDay !== null && (
          <PendingRequestsCard
            pending={pending}
            pastPendingCount={pastPendingCount}
            pendingCount={metrics.pendingReservations}
            firstDay={firstDay}
            storeSlug={storeSlug}
            hasPriorityAction={isFromReeent && paymentsSetup !== null}
            paymentsSetup={paymentsSetup}
            isFromReeent={isFromReeent}
            now={now}
          />
        )}

        <TodayCard
          storeState={storeState}
          metrics={metrics}
          departures={departures}
          returns={returns}
          tomorrowDepartures={tomorrowDepartures}
          tomorrowReturns={tomorrowReturns}
          hasHandledToday={hasHandledToday}
          overdue={overdue}
          week={week}
          nextActivity={nextActivity}
          today={today}
          now={now}
          showPlaces={showPlaces}
          showPreparation={showPreparation}
        />

        {/* The next steps (docs/product/accueil-prochaine-etape.md). */}
        <HomeOffersRow>{nextStep}</HomeOffersRow>

        {/* Once a reservation exists: a month of zeros says nothing yet. */}
        {!isNew && metrics.totalReservations > 0 && <HomeMonthLine metrics={metrics} />}
      </div>
    </div>
  );
};
