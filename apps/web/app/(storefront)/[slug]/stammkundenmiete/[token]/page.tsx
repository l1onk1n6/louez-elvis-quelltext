import { createHash } from "node:crypto";
import { decryptCustomerDocument } from "@/lib/customer-intake/security";
import { getStorefrontUrl } from "@/lib/storefront-url";
import { and, eq, sql } from "drizzle-orm";
import { customerRentalSelfService, customers, db, products, stores } from "@louez/db";
import { notFound } from "next/navigation";
import { StammkundenmieteCustomerForm } from "./customer-form";
import { StammkundenmieteActivePanel } from "./active-panel";
import { getRentalInspectionKind } from "@/lib/reservations/rental-operating-hours";
import { getSelfServiceSettlement } from "@/lib/invoicing/self-service-settlement";
import { TwintRentalPaymentPanel } from "./twint-rental-payment-panel";
import { getTwintRentalPayment } from "@/lib/invoicing/twint-rental-payment";
import { PdfDownloadButton } from "@/components/documents/pdf-download-button";
import { formatRentalMileageTerms } from "@/lib/pdf/mileage-terms";
import { getSelfServiceMileage } from "@/lib/reservations/self-service-mileage";

export default async function StammkundenmieteCustomerPage({ params }: { params: Promise<{ slug: string; token: string }> }) {
  const { slug, token } = await params;
  if (!/^[A-Za-z0-9_-]{40,100}$/.test(token)) notFound();
  const [store] = await db.select({ id: stores.id, name: stores.name, slug: stores.slug, settings: stores.settings }).from(stores).where(eq(stores.slug, slug)).limit(1);
  if (!store) notFound();
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const [journey] = await db.select().from(customerRentalSelfService).where(and(eq(customerRentalSelfService.storeId, store.id), eq(customerRentalSelfService.tokenHash, tokenHash), sql`${customerRentalSelfService.tokenExpiresAt} > NOW()`)).limit(1);
  // Ein geloeschter (oder abgelaufener) Kundenlink zeigt einen Hinweis statt der Fehlerseite.
  if (!journey) return <main className="mx-auto max-w-3xl space-y-6 p-4 sm:p-8"><header><p className="text-sm text-muted-foreground">{store.name}</p><h1 className="text-2xl font-semibold">Selbstmiete</h1></header><section className="space-y-2 rounded-xl border p-6" data-testid="selbstmiete-link-ungueltig"><h2 className="text-xl font-semibold">Dieser Link ist nicht mehr gültig</h2><p>Der persönliche Link wurde zurückgezogen oder ist abgelaufen. Bitte wenden Sie sich an {store.name}, wenn Sie einen neuen Link benötigen.</p></section></main>;
  if (!["awaiting_customer", "extension_processing", "awaiting_pickup", "active", "completed"].includes(journey.status)) notFound();
  const [customer, product] = await Promise.all([
    db.query.customers.findFirst({ where: and(eq(customers.id, journey.customerId), eq(customers.storeId, store.id)), columns: { firstName: true, lastName: true, email: true, phone: true, address: true, postalCode: true, city: true, birthDate: true } }),
    db.query.products.findFirst({ where: and(eq(products.id, journey.productId), eq(products.storeId, store.id)), columns: { name: true }, with: { category: { columns: { name: true } } } }),
  ]);
  if (!customer || !product) notFound();
  const kind = await getRentalInspectionKind(store.id, journey.productId);
  const metered = journey.pickupOperatingHours !== null || (journey.status === "awaiting_customer" && kind === "rippa");
  const accessory = !metered && journey.pickupOdometerKm === null && kind === "accessory";
  // Inklusive Kilometer, wie sie beim Abholen auf die Reservierung gehen (abgemacht oder Fahrzeugvorgabe).
  const mileage = metered || accessory ? null : getSelfServiceMileage({ categoryName: product.category?.name, startDate: journey.startDate, endDate: journey.endDate, agreedDailyAllowanceKm: journey.dailyMileageAllowanceKm, timezone: store.settings?.timezone ?? undefined });
  const mileageText = mileage ? [
    formatRentalMileageTerms(mileage, "de", store.settings?.currency ?? "CHF") ?? `Pro Miettag sind ${mileage.dailyMileageAllowanceKm} km inklusive.`,
    mileage.includedTotalKm ? `Für Ihren Mietzeitraum sind ${mileage.includedTotalKm} km inklusive.` : null,
  ].filter(Boolean).join(" ") : null;
  let childExtensionUrl: string | null = null;
  if (journey.childTokenEncrypted && journey.childTokenIv) {
    try {
      const childToken = decryptCustomerDocument(journey.childTokenEncrypted, journey.childTokenIv).toString("utf8");
      childExtensionUrl = getStorefrontUrl(slug, `/eigenstaendige-anmietung/${encodeURIComponent(childToken)}`);
    } catch { childExtensionUrl = null; }
  }
  const settlement = journey.status === "completed" ? await getSelfServiceSettlement(journey) : null;
  const twintPayment = journey.reservationId && journey.preferredPaymentMethod === "twint" &&
    ["active", "completed", "extension_processing"].includes(journey.status)
    ? await getTwintRentalPayment({ ...journey, id: journey.reservationId, journeyId: journey.id })
    : null;
  const documentBase = `/api/storefront/${encodeURIComponent(slug)}/stammkundenmiete/${encodeURIComponent(token)}/documents`;
  return <main className="mx-auto max-w-3xl space-y-6 p-4 sm:p-8"><header><p className="text-sm text-muted-foreground">{store.name}</p><h1 className="text-2xl font-semibold">Selbstmiete</h1><p>{product.name}</p></header>{twintPayment && <TwintRentalPaymentPanel token={token} storeSlug={slug} initialPayment={twintPayment} />}{journey.status === "completed" ? <section className="space-y-3 rounded-xl border p-6"><h2 className="text-xl font-semibold">Miete abgeschlossen</h2><p>Vielen Dank. Ihr Rückgabeprotokoll wurde gespeichert.</p>{childExtensionUrl && <p>Ihre separate Mietverlängerung: <a className="underline" href={childExtensionUrl}>Verlängerungslink öffnen</a></p>}<div className="flex flex-wrap gap-2"><PdfDownloadButton href={`${documentBase}/contract`} filename="Mietvertrag.pdf">Mietvertrag öffnen</PdfDownloadButton>{(journey.returnProtocolPdf || journey.returnSignature) && <PdfDownloadButton href={`${documentBase}/return`} filename="Rueckgabeprotokoll.pdf">Rückgabeprotokoll öffnen</PdfDownloadButton>}{settlement && (
    <PdfDownloadButton href={`${documentBase}/settlement`} filename="Mietabrechnung.pdf">
      Mietabrechnung öffnen
    </PdfDownloadButton>
  )}{settlement?.documents.map((invoice) => (
    <PdfDownloadButton key={invoice.id} href={`${documentBase}/invoice-${invoice.id}`} filename={`Rechnungsbeleg-${invoice.number}.pdf`}>
      {invoice.type === "credit_note" ? "Gutschrift" : "Rechnung"} {invoice.number}
    </PdfDownloadButton>
  ))}{!settlement?.documents.length && <p className="text-sm text-muted-foreground">Ein Rechnungsbeleg ist noch nicht verfügbar.</p>}</div></section> : journey.status === "extension_processing" ? <section className="rounded-xl border p-6"><h2 className="text-xl font-semibold">Verlängerung vorbereitet</h2><p>Nutzen Sie den neu erstellten Verlängerungslink, um die nächste Mietperiode abzuschliessen.</p></section> : journey.status === "active" ? <><section className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"><strong>Link für die Rückgabe aufbewahren</strong><p className="mt-1">Bitte speichern Sie diese Seite als Lesezeichen oder sichern Sie den Link. Über dieselbe Seite führen Sie später die Rückgabe durch.</p></section><PdfDownloadButton href={`${documentBase}/contract`} filename="Mietvertrag.pdf">Mietvertrag öffnen</PdfDownloadButton><StammkundenmieteActivePanel accessory={accessory} metered={metered} token={token} storeSlug={slug} endDate={journey.endDate?.toISOString() ?? ""} existingExtensionLink={childExtensionUrl} /></> : journey.status === "awaiting_pickup" ? <section className="space-y-4 rounded-xl border p-6"><h2 className="text-xl font-semibold">Anmietung eingereicht</h2><dl className="grid gap-2 text-sm sm:grid-cols-2"><div><dt className="text-muted-foreground">Name</dt><dd className="font-medium">{customer.firstName} {customer.lastName}</dd></div><div><dt className="text-muted-foreground">Fahrzeug</dt><dd className="font-medium">{product.name}</dd></div><div><dt className="text-muted-foreground">Mietbeginn</dt><dd className="font-medium">{journey.startDate?.toLocaleString("de-CH")}</dd></div><div><dt className="text-muted-foreground">Mietende</dt><dd className="font-medium">{journey.endDate?.toLocaleString("de-CH")}</dd></div>{mileageText && <div className="sm:col-span-2"><dt className="text-muted-foreground">Inklusive Kilometer</dt><dd className="font-medium">{mileageText}</dd></div>}</dl><div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-950"><strong>Diese Seite wird für die Rückgabe benötigt.</strong><p className="mt-1">Bitte speichern Sie den Link als Lesezeichen oder an einem sicheren Ort.</p></div></section> : <StammkundenmieteCustomerForm accessory={accessory} metered={metered} token={token} storeSlug={slug} customer={customer} productName={product.name} lockedDates={journey.lockedDates} startDate={journey.startDate?.toISOString() ?? ""} endDate={journey.endDate?.toISOString() ?? ""} segmentKind={journey.segmentKind} rentalPrice={journey.agreedRentalPrice===null?null:Number(journey.agreedRentalPrice)} priceRequiresConfirmation={journey.priceRequiresConfirmation && journey.agreedRentalPrice === null} mileageText={mileageText} pickupAddressInfo={journey.pickupAddress?.trim() || null} />}</main>;
}
