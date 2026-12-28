import { notFound } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { categories, db, products } from "@louez/db";
import { StorefrontSection } from "@/components/storefront/ui/storefront-section";
import { getCustomerSession } from "@/lib/customer-auth/session";
import { getStoreBySlug } from "@/lib/storefront/get-store-by-slug";
import { getStorePeriodRules } from "@/lib/utils/util.store-period-rules";
import { RentalRequestForm } from "./rental-request-form";

export const metadata = { robots: { index: false, follow: false } };

export default async function RentalRequestPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ category?: string; startDate?: string; endDate?: string; customerId?: string }> }) {
  const [{ slug }, query, store] = await Promise.all([params, searchParams, params.then(({ slug }) => getStoreBySlug(slug))]);
  if (!store) notFound();
  const categoryRows = await db.query.categories.findMany({
    where: eq(categories.storeId, store.id),
    columns: { id: true, name: true, slug: true },
    with: { products: { where: and(eq(products.storeId, store.id), eq(products.status, "active")), columns: { id: true } } },
    orderBy: [asc(categories.order)],
  });
  const availableCategories = categoryRows.filter((category) => category.products.length > 0);
  const requestedCategory = query.category?.trim().toLocaleLowerCase("de-CH");
  const selectedCategory = availableCategories.find((category) =>
    category.id === query.category ||
    Boolean(requestedCategory && (
      category.slug?.toLocaleLowerCase("de-CH") === requestedCategory ||
      category.name.trim().toLocaleLowerCase("de-CH") === requestedCategory
    )),
  );
  const options = availableCategories.map(({ id, name }) => ({ id, name }));
  const session = query.customerId ? await getCustomerSession(store.id) : null;
  const linkedCustomer = session && session.customerId === query.customerId ? session.customer : null;
  return <StorefrontSection width="narrow" className="bg-background sm:py-12" contentClassName="max-w-2xl">
    <div className="mb-6"><h1 className="text-2xl font-semibold tracking-tight">Mietanfrage</h1><p className="mt-2 text-sm text-muted-foreground">Wählen Sie Fahrzeugkategorie und Mietzeitraum. Wir prüfen die Verfügbarkeit und melden uns bei Ihnen.</p></div>
    <RentalRequestForm storeSlug={slug} categories={options} rules={getStorePeriodRules(store.settings)} initial={{ category: selectedCategory?.id ?? "", startDate: query.startDate ?? "", endDate: query.endDate ?? "", firstName: linkedCustomer?.firstName ?? "", lastName: linkedCustomer?.lastName ?? "", email: linkedCustomer?.email ?? "", phone: linkedCustomer?.phone ?? "" }} />
  </StorefrontSection>;
}
