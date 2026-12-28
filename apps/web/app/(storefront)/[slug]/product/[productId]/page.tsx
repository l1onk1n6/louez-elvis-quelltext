import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { loadProductForMetadata } from "@/lib/storefront/product-page.loader";

interface ProductPageProps {
  params: Promise<{ slug: string; productId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export const metadata: Metadata = {
  title: "Mietanfrage",
  robots: { index: false, follow: false },
};

export default async function ProductPage({ params, searchParams }: ProductPageProps) {
  const [{ slug, productId }, query] = await Promise.all([params, searchParams]);
  const { product } = await loadProductForMetadata(slug, productId);
  if (!product) notFound();

  const requestParams = new URLSearchParams();
  if (product.category?.id) requestParams.set("category", product.category.id);
  for (const key of ["startDate", "endDate"]) {
    const value = query[key];
    const firstValue = Array.isArray(value) ? value[0] : value;
    if (firstValue) requestParams.set(key, firstValue);
  }
  redirect(`/rental-request${requestParams.size ? `?${requestParams.toString()}` : ""}`);
}
