import { notFound, redirect } from "next/navigation";

import { and, desc, eq } from "drizzle-orm";

import {
  getCustomerFieldValues,
  listCustomerFieldDefinitions,
} from "@louez/api/services/customer-fields";
import { customers, db, products, reservations } from "@louez/db";
import { resolveStoreCustomerFormLayout } from "@louez/validations";

import {
  getDepositStillToReturn,
  hasLiveDepositAuthorization,
} from "@/lib/reservations/util.payment-status";
import { currentUserHasPermission, getCurrentStore } from "@/lib/store-context";

import { CustomerDetailView } from "./customer-detail-view";
import { getCustomerStats, getReservationBalance } from "./util.customer-stats";

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const instant = false;

interface CustomerPageProps {
  params: Promise<{ id: string }>;
}

const CustomerPage = async ({ params }: CustomerPageProps) => {
  const store = await getCurrentStore();

  if (!store) {
    redirect("/onboarding");
  }

  const { id } = await params;

  const customer = await db.query.customers.findFirst({
    where: and(eq(customers.id, id), eq(customers.storeId, store.id)),
    columns: {
      id: true,
      customerType: true,
      firstName: true,
      lastName: true,
      email: true,
      phone: true,
      companyName: true,
      companyNumber: true,
      companyNumberScheme: true,
      vatNumber: true,
      address: true,
      city: true,
      postalCode: true,
      country: true,
      notes: true,
      createdAt: true,
      birthDate: true,
      acquisitionSource: true,
      acquisitionSourceDetail: true,
      createdVia: true,
      socialLinks: true,
      // Elvis (0082/0083/0102): the "Kundenpreise" section.
      isRegularCustomer: true,
      customerGroup: true,
      groupDiscountPercent: true,
      depositAmountOverride: true,
      productPriceOverrides: true,
    },
  });

  if (!customer) {
    notFound();
  }
  const {
    isRegularCustomer,
    customerGroup,
    groupDiscountPercent,
    depositAmountOverride,
    productPriceOverrides,
    ...customerRecord
  } = customer;
  const [pricingProducts, canEditPricing] = await Promise.all([
    db.query.products.findMany({
      where: and(eq(products.storeId, store.id), eq(products.status, "active")),
      columns: { id: true, name: true, price: true, pricingMode: true },
      orderBy: (table, { asc }) => [asc(table.name)],
    }),
    currentUserHasPermission("manage_settings"),
  ]);

  const [customerReservations, definitions, customFields] = await Promise.all([
    db.query.reservations.findMany({
      where: and(eq(reservations.customerId, customer.id), eq(reservations.storeId, store.id)),
      columns: {
        id: true,
        number: true,
        status: true,
        startDate: true,
        endDate: true,
        totalAmount: true,
        depositAmount: true,
        depositStatus: true,
        depositAuthorizationExpiresAt: true,
        currency: true,
        billingSnapshot: true,
        createdAt: true,
      },
      with: {
        items: {
          columns: { id: true, quantity: true, isCustomItem: true, productSnapshot: true },
          with: {
            product: { columns: { name: true } },
          },
        },
        // What was received and is owed (F1, F4), read as the reservation's page reads it.
        payments: {
          columns: {
            id: true,
            amount: true,
            type: true,
            status: true,
            method: true,
            currency: true,
            refundOfPaymentId: true,
            stripeRefundId: true,
            stripePaymentIntentId: true,
            stripeCheckoutSessionId: true,
          },
        },
      },
      orderBy: [desc(reservations.createdAt)],
    }),
    listCustomerFieldDefinitions(store.id, { activeOnly: true, scope: "customer" }),
    getCustomerFieldValues(store.id, customer.id),
  ]);

  const currency = store.settings?.currency || "CHF";
  const history = customerReservations.map(
    ({
      payments,
      depositAmount,
      depositStatus,
      depositAuthorizationExpiresAt,
      currency: reservationCurrency,
      ...reservation
    }) => ({
      ...reservation,
      balance: {
        ...getReservationBalance(
          { ...reservation, depositAmount, currency: reservationCurrency, payments },
          currency,
        ),
        // Read as the reservation list reads them, so both show the same badge.
        depositAuthorized: hasLiveDepositAuthorization({
          depositStatus,
          depositAuthorizationExpiresAt,
        }),
        depositStillToReturn: getDepositStillToReturn(payments),
      },
    }),
  );

  return (
    <CustomerDetailView
      customer={customerRecord}
      pricing={{
        values: {
          isRegularCustomer,
          customerGroup: customerGroup ?? "",
          groupDiscountPercent:
            groupDiscountPercent != null ? String(Number(groupDiscountPercent)) : "",
          depositAmountOverride: depositAmountOverride ?? "",
          productPriceOverrides: productPriceOverrides ?? {},
        },
        products: pricingProducts,
        canEdit: canEditPricing,
      }}
      reservations={history}
      stats={getCustomerStats(history)}
      currency={currency}
      timezone={store.settings?.timezone}
      storeCountry={store.settings?.country ?? "CH"}
      items={resolveStoreCustomerFormLayout({
        settings: store.settings,
        scope: "customer",
        definitions,
      })}
      customFields={customFields}
    />
  );
};

export default CustomerPage;
