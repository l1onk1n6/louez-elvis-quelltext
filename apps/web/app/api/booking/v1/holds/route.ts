import { holdMarketplaceBooking, ApiServiceError } from "@louez/api/services";
import { bookingHoldInputSchema } from "@louez/validations";
import type { NextRequest } from "next/server";

import { env } from "@/env";
import { runReservationEffects } from "@/lib/billing/reservation-effects";
import { bookingJson, bookingServiceError, readBookingPost } from "@/lib/booking-api-route";
import { useLogger, withEvlog } from "@/lib/evlog";
import { marketplaceHoldAdapter } from "@/lib/marketplace-booking";

const handlePost = async (request: NextRequest) => {
  const logger = useLogger();
  try {
    const parsed = await readBookingPost(request, bookingHoldInputSchema);
    if (!parsed.success) return parsed.response;

    return bookingJson(
      await holdMarketplaceBooking({
        input: parsed.data,
        secret: parsed.secret,
        adapter: marketplaceHoldAdapter,
        runReservationEffects,
        /* Ohne Fuehrerschein keine Reservierung -- aber nur, wenn der Betrieb
         * den Schalter gesetzt hat. Siehe BOOKING_REQUIRE_LICENSE. */
        requireLicense: env.BOOKING_REQUIRE_LICENSE === "true",
        /* Elvis (herkunft): wer bucht -- die eigene Webseite ("webseite") ist kein
         * Partner (resolveBookingApiOrigin). */
        partnerName: parsed.partnerName,
        ...(parsed.partnerKeyId ? { partnerKeyId: parsed.partnerKeyId } : {}),
      }),
    );
  } catch (error) {
    if (error instanceof ApiServiceError) return bookingServiceError(error);
    logger.error(error instanceof Error ? error : new Error("Marketplace hold request failed"));
    return bookingJson({ error: "errors.internalServerError" }, 500);
  }
};

export const POST = withEvlog(handlePost);
