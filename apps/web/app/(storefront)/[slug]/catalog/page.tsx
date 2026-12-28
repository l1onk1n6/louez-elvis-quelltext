import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { CategoryBrowseGrid } from "@/components/storefront/category-browse-grid";
import { StorefrontSection } from "@/components/storefront/ui/storefront-section";
import { generateStoreMetadata } from "@/lib/seo";
import { getStoreBySlug } from "@/lib/storefront/get-store-by-slug";
import { loadCatalogCategories } from "@/lib/storefront/catalog.queries";

interface CatalogPageProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export const unstable_dynamicStaleTime = 300;

const first = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

export async function generateMetadata({ params }: CatalogPageProps): Promise<Metadata> {
  const { slug } = await params;
  const [store, t] = await Promise.all([
    getStoreBySlug(slug),
    getTranslations("storefront.meta"),
  ]);
  if (!store) return { title: t("storeNotFound") };
  return generateStoreMetadata(store, {
    title: `Fahrzeugkategorien | ${store.name}`,
    description: `Fahrzeugkategorien bei ${store.name}`,
    path: "/catalog",
    noIndex: true,
  });
}

export default async function CatalogPage({ params, searchParams }: CatalogPageProps) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const store = await getStoreBySlug(slug);
  if (!store) notFound();

  const { categories } = await loadCatalogCategories(store.id);
  const search = (first(query.search) ?? "").trim().toLocaleLowerCase("de-CH");
  const selectedCategory = (first(query.category) ?? "").trim().toLocaleLowerCase("de-CH");
  const filtered = categories.filter((category) => {
    const matchesSearch = !search || category.name.toLocaleLowerCase("de-CH").includes(search);
    const matchesCategory = !selectedCategory || [category.id, category.slug, category.name]
      .filter(Boolean)
      .some((value) => value!.toLocaleLowerCase("de-CH") === selectedCategory);
    return matchesSearch && matchesCategory && category.productIds.length > 0;
  });
  const entries = filtered.map((category) => ({
    id: category.id,
    name: category.name,
    description: null,
    imageUrl: category.imageUrl,
    availableCount: category.productIds.length,
    totalCount: category.productIds.length,
    variant: "category" as const,
    href: `/rental-request?category=${encodeURIComponent(category.id)}`,
  }));

  return (
    <StorefrontSection className="bg-background">
      <main className="space-y-6">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Fahrzeugkategorien</h1>
          <p className="mt-2 text-muted-foreground">
            {search ? `Kategorien passend zu „${search}“` : "Wählen Sie eine Kategorie für Ihre Mietanfrage."}
          </p>
        </div>
        {entries.length ? (
          <CategoryBrowseGrid entries={entries} isAvailabilityLoading={false} showCount={false} showTitle={false} />
        ) : (
          <p role="status" className="rounded-xl border p-6 text-muted-foreground">
            Keine passenden Fahrzeugkategorien gefunden.
          </p>
        )}
      </main>
    </StorefrontSection>
  );
}
