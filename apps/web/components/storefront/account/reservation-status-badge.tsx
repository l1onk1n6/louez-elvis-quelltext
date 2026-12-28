import { useTranslations } from "next-intl";

import { Badge } from "@louez/ui";

import {
  RESERVATION_STATUS_BADGE_VARIANT,
  type ReservationStatus,
} from "@/components/storefront/account/reservation-status.constants";

interface ReservationStatusBadgeProps {
  status: ReservationStatus;
  /**
   * Angebot, dessen 24-Stunden-Frist verstrichen ist. Es bleibt sichtbar — so
   * bestellt — aber als "abgelaufen" statt als offenes Angebot. Kein eigener
   * Status im Enum, darum als Flagge neben dem Status.
   */
  expired?: boolean;
  className?: string;
}

/** The status word in its token colour; the same one on the list and the page. */
export const ReservationStatusBadge = ({
  status,
  expired = false,
  className,
}: ReservationStatusBadgeProps) => {
  const t = useTranslations("storefront.account.status");
  const abgelaufen = expired && status === "quote";

  return (
    <Badge
      variant={abgelaufen ? "expired" : RESERVATION_STATUS_BADGE_VARIANT[status]}
      className={className}
    >
      {abgelaufen ? t("quoteExpired") : t(status)}
    </Badge>
  );
};
