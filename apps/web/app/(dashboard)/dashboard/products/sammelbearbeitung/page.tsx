import { redirect } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { categories, db, products } from "@louez/db";
import { currentUserHasPermission, getCurrentStore, hasMenuAccess } from "@/lib/store-context";
import { BulkEditClient } from "./client";

export const instant = false;

export default async function BulkEditProductsPage() {
  const store = await getCurrentStore();
  if (!store) redirect("/onboarding");
  // SICHERHEIT 01.12.2026: Menuerechte auch serverseitig durchsetzen, nicht nur
  // in der Seitenleiste. Ohne das ist die Seite per Adresse erreichbar.
  if (!(await hasMenuAccess("products"))) redirect("/dashboard");
  if (!(await currentUserHasPermission("manage_settings"))) redirect("/dashboard/products");
  const [productRows, categoryRows] = await Promise.all([
    db.select({ id: products.id, name: products.name, categoryName: categories.name, price: products.price, quantity: products.quantity })
      .from(products).leftJoin(categories, eq(products.categoryId, categories.id))
      .where(eq(products.storeId, store.id)).orderBy(asc(products.name)).limit(500),
    db.query.categories.findMany({ where: eq(categories.storeId, store.id), columns: { id: true, name: true }, orderBy: [asc(categories.name)] }),
  ]);
  return <main className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6"><div><h1 className="text-2xl font-bold">Sammelbearbeitung</h1><p className="text-muted-foreground">Kategorie, Preis und weitere Produkteigenschaften gemeinsam ändern.</p></div><BulkEditClient products={productRows} categories={categoryRows} /></main>;
}
