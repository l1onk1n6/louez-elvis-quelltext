import { createInvoiceArchive, queryInvoiceExport } from "@/lib/export/invoices";
import { canExportInvoices, invoiceExportDateRangeSchema } from "@/lib/export/types";
import { getCurrentStore } from "@/lib/store-context";

const responseHeaders = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

export async function GET(request: Request) {
  const store = await getCurrentStore();
  if (!store) return new Response("Bitte melden Sie sich an.", { status: 401, headers: responseHeaders });
  if (!canExportInvoices(store.role)) {
    return new Response("Der Rechnungsexport ist Inhabern und Administratoren vorbehalten.", { status: 403, headers: responseHeaders });
  }

  const params = new URL(request.url).searchParams;
  const range = invoiceExportDateRangeSchema.safeParse({
    startDate: params.get("startDate"),
    endDate: params.get("endDate"),
  });
  if (!range.success) {
    return new Response("Bitte wählen Sie einen gültigen Zeitraum. Das Bis-Datum darf vor dem Von-Datum nicht liegen.", {
      status: 400, headers: responseHeaders,
    });
  }

  const { startDate, endDate } = range.data;
  const invoices = await queryInvoiceExport(store.id, startDate, endDate);
  const filename = "rechnungen-" + startDate + "-bis-" + endDate + ".zip";
  return new Response(createInvoiceArchive(invoices), {
    headers: {
      ...responseHeaders,
      "Content-Type": "application/zip",
      "Content-Disposition": 'attachment; filename="' + filename + '"',
    },
  });
}
