const PDF_DATA_URL_PREFIX = "data:application/pdf;base64,";

export function safePdfFileName(fileName: string): string {
  const sanitized = fileName.replace(/[^a-zA-Z0-9._-]/g, "-");
  return sanitized.endsWith(".pdf") ? sanitized : `${sanitized || "invoice"}.pdf`;
}

export function decodeStoredInvoicePdf(fileUrl: string | null | undefined): Buffer | null {
  if (!fileUrl?.startsWith(PDF_DATA_URL_PREFIX)) return null;
  const pdf = Buffer.from(fileUrl.slice(PDF_DATA_URL_PREFIX.length), "base64");
  return pdf.subarray(0, 5).toString("ascii") === "%PDF-" ? pdf : null;
}

export function buildPdfResponse(fileUrl: string, fileName: string): Response {
  if (!fileUrl.startsWith(PDF_DATA_URL_PREFIX)) {
    return new Response("Invoice PDF not available", { status: 404 });
  }

  const pdf = decodeStoredInvoicePdf(fileUrl);
  if (!pdf) {
    return new Response("Invalid invoice PDF", { status: 500 });
  }

  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${safePdfFileName(fileName)}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
