import { eq } from "drizzle-orm";
import { db, stores } from "@louez/db";
import { getCurrentStore, hasMenuAccess, hasPermission } from "@/lib/store-context";
import { renderQuickRentalContract } from "@/lib/pdf/quick-rental-contract";
const ALLOWED = new Set(["Kleinwagen", "Limousine", "Kombi", "SUV", "Kleinbus", "Transporter L2", "Transporter L3", "Anhänger", "Autotransportanhänger"]);
export async function GET(request: Request) {
  const store = await getCurrentStore();
  if (!store || !hasPermission(store.role, "write")) return new Response("Unauthorized", { status: 401 });
  // SICHERHEIT 29.11.2026: Menuerechte auch serverseitig durchsetzen.
  if (!(await hasMenuAccess("fastTrack"))) return new Response("Unauthorized", { status: 401 });
  const url = new URL(request.url); const vehicleCategory = url.searchParams.get("vehicleCategory") ?? "";
  const startDate = new Date(url.searchParams.get("startDate") ?? ""); const endDate = new Date(url.searchParams.get("endDate") ?? "");
  if (!ALLOWED.has(vehicleCategory) || !Number.isFinite(startDate.getTime()) || !Number.isFinite(endDate.getTime()) || endDate <= startDate) return new Response("Invalid request", { status: 400 });
  const storeRecord = await db.query.stores.findFirst({ where: eq(stores.id, store.id) });
  if (!storeRecord) return new Response("Not found", { status: 404 });
  const pdf = await renderQuickRentalContract({
    customer: { firstName: "", lastName: "", email: "", phone: null, address: null, postalCode: null, city: null },
    product: { name: vehicleCategory, categoryName: vehicleCategory },
    store: { name: storeRecord.name, address: storeRecord.address, phone: storeRecord.phone, email: storeRecord.email }, startDate, endDate,
  });
  const safeName = vehicleCategory.replace(/[^a-zA-Z0-9_-]+/g, "-");
  return new Response(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="Mietanfrage-${safeName}.pdf"`, "Cache-Control": "private, no-store" } });
}
