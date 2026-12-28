import { and, eq } from "drizzle-orm";

import { db, marketplaceLicenseUploads } from "@louez/db";
import { decryptCustomerDocument } from "@/lib/customer-intake/security";
import { getCurrentStore, hasMenuAccess, hasPermission } from "@/lib/store-context";

/*
 * Ausgabe der Fuehrerschein-Scans einer Online-Buchung, fuer das Dashboard.
 *
 * Gegenstueck zum Schalterweg (fast-track/documents). Rechte wie dort: ohne
 * Anmeldung, Leserecht UND Menuezugang zu den Reservierungen kommt nichts
 * heraus -- siehe die Sicherheitsnotiz vom 29.11.2026, ohne die Menuepruefung
 * waeren entschluesselte Ausweis-Scans fuer jedes Mitarbeiterkonto abrufbar.
 *
 * Nie zwischenspeichern: no-store, und nosniff gegen Typverwirrung.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ reservationId: string; side: string }> },
) {
  const store = await getCurrentStore();
  if (!store || !hasPermission(store.role, "read")) {
    return new Response("Unauthorized", { status: 401 });
  }
  if (!(await hasMenuAccess("reservations"))) {
    return new Response("Unauthorized", { status: 401 });
  }

  const { reservationId, side } = await context.params;
  if (side !== "front" && side !== "back") return new Response("Not found", { status: 404 });

  const row = await db.query.marketplaceLicenseUploads.findFirst({
    where: and(
      eq(marketplaceLicenseUploads.reservationId, reservationId),
      eq(marketplaceLicenseUploads.storeId, store.id),
    ),
  });
  if (!row) return new Response("Not found", { status: 404 });

  try {
    const data = decryptCustomerDocument(
      side === "front" ? row.frontEncrypted : row.backEncrypted,
      side === "front" ? row.frontIv : row.backIv,
    );
    return new Response(new Uint8Array(data), {
      headers: {
        "Content-Type": side === "front" ? row.frontType : row.backType,
        "Content-Disposition": `inline; filename="license-${side}"`,
        "Cache-Control": "private, no-store, max-age=0",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response("Document unavailable", { status: 500 });
  }
}
