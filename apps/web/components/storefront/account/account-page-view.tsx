import { PackageIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@louez/ui";
import { ReservationListSection } from "@/components/storefront/account/reservation-list-section";
import type { ReservationListItem } from "@/components/storefront/account/reservation-list-card";
import { isCurrentReservationStatus } from "@/components/storefront/account/reservation-status.constants";
import { EmptyState } from "@/components/storefront/ui/empty-state";
import { SectionHeader } from "@/components/storefront/ui/section-header";
import { StorefrontLink } from "@/components/storefront/ui/storefront-link";
import { StorefrontSection } from "@/components/storefront/ui/storefront-section";

interface AccountPageViewProps {
  items: ReservationListItem[];
  /** Elvis (selbstmiete, elvis.13): offene/laufende Selbstmieten des Kunden mit Link zur Selbstmiete-Seite. */
  selfServiceRentals?: { id: string; productName: string; periodLabel: string | null }[];
  prefetch?: boolean;
  onOpenReservation?: (id: string) => void;
}

export const AccountPageView = ({
  items,
  selfServiceRentals = [],
  prefetch,
  onOpenReservation,
}: AccountPageViewProps) => {
  const t = useTranslations("storefront.account");
  const ongoing = items.filter((item) => item.status === "ongoing");
  const current = items.filter(
    (item) => isCurrentReservationStatus(item.status) && item.status !== "ongoing",
  );
  const past = items.filter((item) => !isCurrentReservationStatus(item.status));

  return (
    <StorefrontSection contentClassName="flex max-w-5xl flex-col gap-6 sm:gap-8">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <SectionHeader level="h1" title={t("myReservations")} className="mb-zero min-w-0 sm:mb-zero" />
        <Button render={<StorefrontLink href="/catalog" prefetch={prefetch} />}>
          {t("startRental")}
        </Button>
      </header>

      {selfServiceRentals.length > 0 && (
        <section className="space-y-3" aria-labelledby="self-service-rentals">
          <h2 id="self-service-rentals" className="text-lg font-semibold">{t("selfServiceRentals")}</h2>
          <ul className="divide-y rounded-xl border px-4">
            {selfServiceRentals.map(({ id, productName, periodLabel }) => (
              <li key={id} className="flex flex-wrap items-center justify-between gap-3 py-4">
                <div>
                  <p className="font-medium">{productName}</p>
                  {periodLabel && <p className="text-sm text-muted-foreground">{periodLabel}</p>}
                </div>
                <Button
                  variant="outline"
                  render={<StorefrontLink href={"/account/self-service/" + id} prefetch={false} />}
                >
                  {t("openSelfServiceRental")}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {items.length === 0 ? (
        <EmptyState
          icon={<PackageIcon />}
          title={t("noReservations")}
          description={t("noReservationsDescription")}
          tone="card"
        />
      ) : (
        <>
          <ReservationListSection
            title={t("status.ongoing")}
            reservations={ongoing}
            prefetch={prefetch}
            onOpenReservation={onOpenReservation}
          />
          <ReservationListSection
            title={t("currentReservations")}
            reservations={current}
            prefetch={prefetch}
            onOpenReservation={onOpenReservation}
          />
          <ReservationListSection
            title={t("pastReservations")}
            reservations={past}
            prefetch={prefetch}
            onOpenReservation={onOpenReservation}
          />
        </>
      )}
    </StorefrontSection>
  );
};
