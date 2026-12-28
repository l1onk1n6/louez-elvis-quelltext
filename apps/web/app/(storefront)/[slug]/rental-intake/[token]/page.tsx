import { and, eq, gt, isNull } from "drizzle-orm";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { customers, db, quickRentalRequests } from "@louez/db";
import { StorefrontSection } from "@/components/storefront/ui/storefront-section";
import { getStoreBySlug } from "@/lib/storefront/get-store-by-slug";
import { hashCustomerIntakeToken } from "@/lib/customer-intake/security";

import { getIntakeVehicleCategories } from "@/lib/fast-track/categories";

import { CustomerRentalIntakeForm } from "./intake-form";

export const metadata = { robots: { index: false, follow: false } };

interface PageProps {
  params: Promise<{ slug: string; token: string }>;
}

export default async function CustomerRentalIntakePage({ params }: PageProps) {
  const { slug, token } = await params;
  const store = await getStoreBySlug(slug);
  if (!store) notFound();

  const t = await getTranslations("storefront.account");
  const rows = await db
    .select({
      requestId: quickRentalRequests.id,
      vehicleCategory: quickRentalRequests.vehicleCategory,
      startDate: quickRentalRequests.startDate,
      endDate: quickRentalRequests.endDate,
      firstName: customers.firstName,
      lastName: customers.lastName,
      email: customers.email,
      phone: customers.phone,
      address: customers.address,
      city: customers.city,
      postalCode: customers.postalCode,
      birthDate: customers.birthDate,
    })
    .from(quickRentalRequests)
    .leftJoin(customers, eq(quickRentalRequests.customerId, customers.id))
    .where(and(
      eq(quickRentalRequests.storeId, store.id),
      eq(quickRentalRequests.customerIntakeTokenHash, hashCustomerIntakeToken(token)),
      eq(quickRentalRequests.status, "active"),
      gt(quickRentalRequests.customerIntakeTokenExpiresAt, new Date()),
      isNull(quickRentalRequests.customerIntakeSubmittedAt),
    ))
    .limit(1);

  const request = rows[0];
  const vehicleCategories = request ? await getIntakeVehicleCategories(store.id) : [];
  return (
    <StorefrontSection width="narrow" className="bg-background sm:py-12" contentClassName="max-w-2xl">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight">{t("intakeTitle")}</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{t("intakeDescription")}</p>
      </div>
      {request ? (
        <CustomerRentalIntakeForm
          storeSlug={slug}
          token={token}
          initial={request}
          vehicleCategories={vehicleCategories}
        />
      ) : (
        <div role="alert" className="rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm">
          {t("intakeExpired")}
        </div>
      )}
    </StorefrontSection>
  );
}
