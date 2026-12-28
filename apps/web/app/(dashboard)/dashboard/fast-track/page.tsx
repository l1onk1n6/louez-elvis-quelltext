import { redirect } from "next/navigation";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { categories, customerIntakeDocuments, customers, db, products, quickRentalRequests, users } from "@louez/db";
import { getCurrentStore, hasMenuAccess, hasPermission } from "@/lib/store-context";
import { FastTrackForm } from "./fast-track-form";
export const instant = false;
export default async function FastTrackPage() {
  const store = await getCurrentStore();
  if (!store) redirect("/onboarding");
  if (!hasPermission(store.role, "write")) redirect("/dashboard");
  // SICHERHEIT 29.11.2026: Menuerechte auch serverseitig durchsetzen, nicht nur in der Seitenleiste.
  if (!(await hasMenuAccess("fastTrack"))) redirect("/dashboard");
  const [requestRows, documentRows, productRows, categoryRows, customerRows] = await Promise.all([
    db.select({
      id: quickRentalRequests.id,
      vehicleCategory: quickRentalRequests.vehicleCategory,
      productName: sql<string>`coalesce(${products.name}, ${quickRentalRequests.vehicleCategory}, 'Fahrzeug nach Absprache')`,
      productId: quickRentalRequests.productId,
      customerName: sql<string>`coalesce(nullif(trim(concat(${customers.firstName}, ' ', ${customers.lastName})), ''), 'Kundendaten noch offen')`,
      customerId: quickRentalRequests.customerId,
      customerEmail: customers.email,
      customerPhone: customers.phone,
      customerAddress: customers.address,
      customerPostalCode: customers.postalCode,
      customerCity: customers.city,
      customerCountry: customers.country,
      customerBirthDate: customers.birthDate,
      creatorName: users.name,
      startDate: quickRentalRequests.startDate,
      endDate: quickRentalRequests.endDate,
      intakeSubmittedAt: quickRentalRequests.customerIntakeSubmittedAt,
      submittedContact: quickRentalRequests.submittedContact,
      driverLicenseDeferred: quickRentalRequests.driverLicenseDeferred,
    }).from(quickRentalRequests)
      .leftJoin(products, eq(quickRentalRequests.productId, products.id))
      .leftJoin(customers, eq(quickRentalRequests.customerId, customers.id))
      .leftJoin(users, eq(quickRentalRequests.createdByUserId, users.id))
      .where(and(eq(quickRentalRequests.storeId, store.id), eq(quickRentalRequests.status, "active")))
      .orderBy(desc(quickRentalRequests.startDate))
      .limit(100),
    db.query.customerIntakeDocuments.findMany({ where: eq(customerIntakeDocuments.storeId, store.id), columns: { quickRentalRequestId: true } }),
    db.select({ id: products.id, name: products.name, categoryName: categories.name })
      .from(products)
      .leftJoin(categories, eq(products.categoryId, categories.id))
      .where(and(eq(products.storeId, store.id), eq(products.status, "active")))
      .orderBy(asc(products.name)),
    db.query.categories.findMany({ where: eq(categories.storeId, store.id), columns: { id: true, name: true }, orderBy: [asc(categories.order)] }),
    db.query.customers.findMany({ where: eq(customers.storeId, store.id), columns: { id: true, firstName: true, lastName: true, email: true, phone: true }, orderBy: [asc(customers.firstName)] }),
  ]);
  const documentRequestIds = new Set(documentRows.map((row) => row.quickRentalRequestId));
  return <FastTrackForm products={productRows} categories={categoryRows} customers={customerRows} requests={requestRows.map(({ submittedContact, ...request }) => ({
    ...request,
    ...(submittedContact ? {
      customerName: [submittedContact.firstName, submittedContact.lastName].join(" "),
      customerPhone: submittedContact.phone,
      customerEmail: submittedContact.email,
      customerAddress: submittedContact.address,
      customerPostalCode: submittedContact.postalCode,
      customerCity: submittedContact.city,
      customerCountry: "CH",
      customerBirthDate: submittedContact.birthDate ?? request.customerBirthDate,
    } : {}),
    hasSubmittedContact: submittedContact !== null,
    hasDocuments: documentRequestIds.has(request.id),
    intakeSubmitted: Boolean(request.intakeSubmittedAt),
  }))} />;
}
