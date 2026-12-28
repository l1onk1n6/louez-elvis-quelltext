import { createHash } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { customerRentalSelfService, db, documents, invoicePayments, invoices, payments, stores } from "@louez/db";
import { buildPdfResponse } from "@/lib/invoicing/util.pdf-response";
import { getSelfServiceSettlement, renderSelfServiceSettlement } from "@/lib/invoicing/self-service-settlement";
import { generateContract } from "@/lib/pdf/generate";

export async function GET(_request: Request, { params }: { params: Promise<{ slug: string; token: string; type: string }> }) {
  const { slug, token, type } = await params;
  const invoiceId = /^invoice-([A-Za-z0-9_-]{21})$/.exec(type)?.[1];
  if (!/^[A-Za-z0-9_-]{40,100}$/.test(token) || (!invoiceId && !["contract", "invoice", "return", "settlement"].includes(type))) return new Response("Not found", { status: 404 });
  const store = await db.query.stores.findFirst({ where: eq(stores.slug, slug), columns: { id: true, name: true, settings: true } });
  if (!store) return new Response("Not found", { status: 404 });
  const journey = await db.query.customerRentalSelfService.findFirst({ where: and(eq(customerRentalSelfService.storeId, store.id), eq(customerRentalSelfService.tokenHash, createHash("sha256").update(token).digest("hex")), sql`${customerRentalSelfService.tokenExpiresAt} > NOW()`) });
  if (!journey?.reservationId) return new Response("Not found", { status: 404 });
  if (invoiceId && journey.status !== "completed") {
    if (journey.preferredPaymentMethod !== "twint" || !["active", "extension_processing"].includes(journey.status)) {
      return new Response("Not found", { status: 404 });
    }
    const [file] = await db.select({ fileUrl: documents.fileUrl, fileName: documents.fileName })
      .from(invoices)
      .innerJoin(documents, eq(documents.id, invoices.documentId))
      .innerJoin(invoicePayments, eq(invoicePayments.invoiceId, invoices.id))
      .innerJoin(payments, eq(payments.id, invoicePayments.paymentId))
      .where(and(
        eq(invoices.id, invoiceId),
        eq(invoices.type, "invoice"),
        eq(invoices.storeId, store.id),
        eq(invoices.customerId, journey.customerId),
        eq(invoices.reservationId, journey.reservationId),
        eq(documents.reservationId, journey.reservationId),
        eq(payments.reservationId, journey.reservationId),
        eq(payments.type, "rental"),
        eq(payments.method, "twint"),
      )).limit(1);
    return file ? buildPdfResponse(file.fileUrl, file.fileName) : new Response("Not found", { status: 404 });
  }
  if (((type === "invoice" || type === "return" || type === "settlement") && journey.status !== "completed") ||
      (type === "contract" && !["awaiting_pickup", "active", "extension_processing", "completed"].includes(journey.status))) {
    return new Response("Not found", { status: 404 });
  }
  if (invoiceId || type === "settlement") {
    const settlement = await getSelfServiceSettlement(journey);
    if (!settlement) return new Response("Not found", { status: 404 });
    if (type === "settlement") {
      try {
        const pdf = await renderSelfServiceSettlement(settlement, store.name, store.settings?.timezone ?? "Europe/Zurich", store.settings?.currency ?? "CHF");
        return buildPdfResponse("data:application/pdf;base64," + pdf.toString("base64"), "Mietabrechnung.pdf");
      } catch {
        return new Response("Document temporarily unavailable", { status: 503, headers: { "Cache-Control": "private, no-store" } });
      }
    }
    const invoice = settlement.documents.find((entry) => entry.id === invoiceId);
    if (!invoice) return new Response("Not found", { status: 404 });
    const file = await db.query.documents.findFirst({
      where: and(eq(documents.id, invoice.documentId), eq(documents.reservationId, invoice.reservationId)),
      columns: { fileName: true, fileUrl: true },
    });
    return file ? buildPdfResponse(file.fileUrl, file.fileName) : new Response("Not found", { status: 404 });
  }

  let document: { fileUrl: string; fileName: string } | null | undefined = type === "return" ? null : await db.query.documents.findFirst({
    where: and(eq(documents.reservationId, journey.reservationId), eq(documents.type, type === "invoice" ? "invoice" : "contract")),
    orderBy: [desc(documents.generatedAt)],
  });
  if (type === "return" && journey.returnProtocolPdf && journey.returnProtocolFilename) {
    document = { fileUrl: journey.returnProtocolPdf, fileName: journey.returnProtocolFilename };
  }
  if (type === "return" && !document && journey.returnSignature) {
    try {
      // v3: eigene Rueckgabe-Kopie mit G8a; bis dahin der Vertrag mit Rueckgabeteil.
      document = await generateContract({ reservationId: journey.reservationId });
    } catch {
      return new Response("Document temporarily unavailable", { status: 503, headers: { "Cache-Control": "private, no-store" } });
    }
  }
  if (type === "contract") {
    try {
      document = await generateContract({ reservationId: journey.reservationId });
    } catch (error) {
      console.error("Self-service contract could not be generated on demand", error);
      return new Response("Document temporarily unavailable", { status: 503, headers: { "Cache-Control": "private, no-store" } });
    }
  }
  if (!document?.fileUrl.startsWith("data:application/pdf;base64,")) return new Response("Document not available", { status: 404 });
  return buildPdfResponse(document.fileUrl, document.fileName);
}
