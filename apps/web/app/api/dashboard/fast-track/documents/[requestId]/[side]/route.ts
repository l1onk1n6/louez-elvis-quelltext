import { and, eq } from "drizzle-orm";

import { customerIntakeDocuments, db } from "@louez/db";
import { decryptCustomerDocument } from "@/lib/customer-intake/security";
import { getCurrentStore, hasMenuAccess, hasPermission } from "@/lib/store-context";


export async function GET(_request: Request, context: { params: Promise<{ requestId: string; side: string }> }) {
  const store = await getCurrentStore();
  if (!store || !hasPermission(store.role, "read")) return new Response("Unauthorized", { status: 401 });
  // SICHERHEIT 29.11.2026: ohne diese Zeile sind die entschluesselten Ausweis-Scans fuer
  // jedes Mitarbeiterkonto abrufbar, auch wenn der Menuepunkt entzogen wurde.
  if (!(await hasMenuAccess("fastTrack"))) return new Response("Unauthorized", { status: 401 });
  const { requestId, side } = await context.params;
  if (side !== "front" && side !== "back") return new Response("Not found", { status: 404 });
  const row = await db.query.customerIntakeDocuments.findFirst({ where: and(eq(customerIntakeDocuments.quickRentalRequestId, requestId), eq(customerIntakeDocuments.storeId, store.id)) });
  if (!row) return new Response("Not found", { status: 404 });
  try {
    const data = decryptCustomerDocument(side === "front" ? row.frontEncrypted : row.backEncrypted, side === "front" ? row.frontIv : row.backIv);
    return new Response(new Uint8Array(data), { headers: { "Content-Type": side === "front" ? row.frontType : row.backType, "Content-Disposition": `inline; filename="license-${side}"`, "Cache-Control": "private, no-store, max-age=0", "X-Content-Type-Options": "nosniff" } });
  } catch {
    return new Response("Document unavailable", { status: 500 });
  }
}
