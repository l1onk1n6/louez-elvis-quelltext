import { formatRentalMileageTerms } from "@/lib/pdf/mileage-terms";
import "server-only";

import { customerRentalSelfService, db, invoices, payments, reservations } from "@louez/db";
import { Document, Page, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { and, asc, eq, inArray, like, or } from "drizzle-orm";

type Journey = Pick<typeof customerRentalSelfService.$inferSelect,
  "id" | "storeId" | "customerId" | "productId" | "reservationId">;

export async function getSelfServiceSettlement(journey: Journey) {
  const candidates = await db.select({
    id: customerRentalSelfService.id,
    parentId: customerRentalSelfService.parentId,
    reservationId: customerRentalSelfService.reservationId,
    status: customerRentalSelfService.status,
  }).from(customerRentalSelfService).where(and(
    eq(customerRentalSelfService.storeId, journey.storeId),
    eq(customerRentalSelfService.customerId, journey.customerId),
    eq(customerRentalSelfService.productId, journey.productId),
  ));
  const byId = new Map(candidates.map((row) => [row.id, row]));
  function rootOf(id: string) {
    const seen = new Set<string>();
    let current = byId.get(id);
    while (current?.parentId) {
      if (seen.has(current.id)) return undefined;
      seen.add(current.id);
      current = byId.get(current.parentId);
    }
    return current?.id;
  }
  const root = rootOf(journey.id);
  if (!root) return null;

  const ids = candidates.flatMap((row) =>
    row.status === "completed" && row.reservationId && rootOf(row.id) === root ? [row.reservationId] : [],
  );
  if (ids.length === 0) return null;

  const segments = await db.query.reservations.findMany({
    columns: { id: true, number: true, startDate: true, endDate: true, subtotalAmount: true, dailyMileageAllowanceKm: true, mileageRatePerKm: true },
    where: and(inArray(reservations.id, ids), eq(reservations.storeId, journey.storeId), eq(reservations.customerId, journey.customerId)),
    orderBy: [asc(reservations.startDate)],
  });
  if (!segments.some((segment) => segment.id === journey.reservationId)) return null;
  const verifiedIds = segments.map((segment) => segment.id);
  const [documents, mileage] = await Promise.all([
    db.query.invoices.findMany({
      columns: { id: true, documentId: true, reservationId: true, number: true, issueDate: true, currency: true, totalInclTax: true, type: true },
      where: and(inArray(invoices.reservationId, verifiedIds), eq(invoices.storeId, journey.storeId), eq(invoices.customerId, journey.customerId)),
      orderBy: [asc(invoices.issueDate), asc(invoices.number)],
    }),
    db.query.payments.findMany({
      columns: { id: true, reservationId: true, currency: true, amount: true, notes: true, status: true },
      where: and(inArray(payments.reservationId, verifiedIds), eq(payments.type, "adjustment"),
        inArray(payments.status, ["pending", "completed"]),
        // elvis.17: die Verspaetung steht als eigene Nachbelastung daneben.
        or(like(payments.notes, "Mehrkilometer:%"), like(payments.notes, "Verspätung:%"))),
    }),
  ]);
  return { segments, documents, mileage };
}

type Settlement = NonNullable<Awaited<ReturnType<typeof getSelfServiceSettlement>>>;

export function renderSelfServiceSettlement(data: Settlement, storeName: string, timezone: string, currency: string) {
  const date = new Intl.DateTimeFormat("de-CH", { dateStyle: "medium", timeStyle: "short", timeZone: timezone });
  const amount = (value: string | null, currency: string | null) =>
    value !== null && currency ? new Intl.NumberFormat("de-CH", { style: "currency", currency }).format(Number(value)) : "–";
  const mileageCharges = data.mileage.filter((charge) => charge.notes?.startsWith("Mehrkilometer:"));
  const lateCharges = data.mileage.filter((charge) => charge.notes?.startsWith("Verspätung:"));
  return renderToBuffer(
    <Document title="Mietabrechnung">
      <Page size="A4" style={{ padding: 40, fontFamily: "Helvetica", fontSize: 11, lineHeight: 1.45 }}>
        <Text>{storeName}</Text>
        <Text style={{ fontSize: 23, marginBottom: 10 }}>Mietabrechnung</Text>
        <Text style={{ marginBottom: 16 }}>Übersicht zur Rückgabe. Die aufgeführten Rechnungen und Gutschriften bleiben die massgeblichen Belege.</Text>
        <Text style={{ fontFamily: "Helvetica-Bold", marginBottom: 6 }}>Mietabschnitte</Text>
        {data.segments.map((segment) => {
          const mileageTerms = formatRentalMileageTerms(segment, "de", currency);
          return (
            <View key={segment.id} wrap={false} style={{ marginBottom: 7 }}>
              <Text>{segment.number} · {amount(segment.subtotalAmount, currency)}</Text>
              <Text>{date.format(segment.startDate)} bis {date.format(segment.endDate)}</Text>
              {mileageTerms && <Text>{mileageTerms}</Text>}
            </View>
          );
        })}
        <Text style={{ fontFamily: "Helvetica-Bold", marginTop: 12, marginBottom: 6 }}>Mehrkilometer</Text>
        {mileageCharges.length === 0 && <Text>Keine Mehrkilometer berechnet.</Text>}
        {mileageCharges.map((charge) => (
          <Text key={charge.id}>{charge.notes} · {amount(charge.amount, charge.currency)} ({charge.status === "completed" ? "bezahlt" : "offen"})</Text>
        ))}
        {lateCharges.length > 0 && <Text style={{ fontFamily: "Helvetica-Bold", marginTop: 12, marginBottom: 6 }}>Verspätete Rückgabe</Text>}
        {lateCharges.map((charge) => (
          <Text key={charge.id}>{charge.notes} · {amount(charge.amount, charge.currency)} ({charge.status === "completed" ? "bezahlt" : "offen"})</Text>
        ))}
        <Text style={{ fontFamily: "Helvetica-Bold", marginTop: 12, marginBottom: 6 }}>Ausgestellte Belege</Text>
        {data.documents.length === 0 && <Text>Zurzeit ist kein Rechnungsbeleg verfügbar.</Text>}
        {data.documents.map((invoice) => (
          <Text key={invoice.id}>{invoice.type === "credit_note" ? "Gutschrift" : "Rechnung"} {invoice.number} · {invoice.issueDate} · {amount(invoice.totalInclTax, invoice.currency)}</Text>
        ))}
      </Page>
    </Document>,
  );
}
