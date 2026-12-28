import { and, eq } from "drizzle-orm";
import { z } from "zod";

import type { ApiEffectSenders } from "@louez/api/platform/effects";
import { db, reservations } from "@louez/db";

import { cancelTwintRentalReceivable } from "./cancel-twint-rental";

/** The payload as services/reservation-status.ts writes it; anything else is refused. */
const payloadSchema = z.object({
  storeId: z.string().min(1),
  reservationId: z.string().min(1),
});

/**
 * Elvis (twint, wie elvis.13): Sender von `reservation.twintRentalCancellation`. Stellt fuer den
 * noch offenen Betrag des Vorab-Belegs einer stornierten TWINT-Selbstmiete die Gutschrift aus
 * (`cancelTwintRentalReceivable`, in elvis.13 direkt im Storno). Die Buchung wird dafuer gesperrt;
 * ein zweiter Lauf findet keinen offenen Betrag mehr und stellt nichts aus. Ist die Buchung nicht
 * mehr storniert (wieder geoeffnet), unterbleibt die Gutschrift.
 */
export function createTwintRentalCancellationEffectSenders(): Pick<
  ApiEffectSenders,
  "reservation.twintRentalCancellation"
> {
  return {
    "reservation.twintRentalCancellation": async (payload, context) => {
      const parsed = payloadSchema.safeParse(payload);
      if (!parsed.success) return { abandoned: "payload_invalid", report: true };
      const { storeId, reservationId } = parsed.data;
      if (storeId !== context.row.storeId || reservationId !== context.row.reservationId) {
        return { abandoned: "row_mismatch", report: true };
      }
      await context.assertClaim();
      const done = await db.transaction(async (tx) => {
        const [locked] = await tx
          .select({ status: reservations.status })
          .from(reservations)
          .where(and(eq(reservations.id, reservationId), eq(reservations.storeId, storeId)))
          .for("update");
        if (!locked) return "gone" as const;
        if (!["cancelled", "rejected", "declined"].includes(locked.status)) return "reopened" as const;
        await cancelTwintRentalReceivable(tx, storeId, reservationId, new Date());
        return "done" as const;
      });
      if (done === "gone") return { skipped: "not_applicable: reservation gone" };
      if (done === "reopened") return { skipped: "not_applicable: reservation no longer cancelled" };
    },
  };
}
