import Link from "next/link";
import { redirect } from "next/navigation";

import { and, asc, eq } from "drizzle-orm";
import { getTranslations } from "next-intl/server";

import { Button } from "@louez/ui";
import { customers, db, products } from "@louez/db";

import { getCurrentStore, hasMenuAccess } from "@/lib/store-context";

import { NewInvoiceForm } from "./new-invoice-form";

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const instant = false;

/** So viele Kunden passen in die Auswahl; darueber hinaus legt man neu an. */
const CUSTOMER_LIMIT = 500;

const NewInvoicePage = async () => {
  const store = await getCurrentStore();
  if (!store) redirect("/onboarding");
  // v3: Menuerecht auch serverseitig, wie die Uebersicht (elvis.13 liess es hier aus).
  if (!(await hasMenuAccess("invoices"))) redirect("/dashboard");

  const [t, rows, productRows] = await Promise.all([
    getTranslations("dashboard.invoices.new"),
    db
      .select({
        id: customers.id,
        firstName: customers.firstName,
        lastName: customers.lastName,
        companyName: customers.companyName,
        email: customers.email,
      })
      .from(customers)
      .where(eq(customers.storeId, store.id))
      .orderBy(asc(customers.lastName), asc(customers.firstName))
      .limit(CUSTOMER_LIMIT),
    // G8b (Wunsch Freie Rechnung): Katalogprodukte mit hinterlegtem Preis, z. B. Chauffeur-Service pro km.
    // Die Auswahl fuellt nur Bezeichnung und Einzelpreis; die Position bleibt frei (kein Bestand, kein Zeitraum).
    db
      .select({ id: products.id, name: products.name, price: products.price })
      .from(products)
      .where(and(eq(products.storeId, store.id), eq(products.status, "active")))
      .orderBy(asc(products.name))
      .limit(CUSTOMER_LIMIT),
  ]);

  const options = rows.map((row) => {
    const name =
      row.companyName?.trim() ||
      [row.firstName, row.lastName].filter(Boolean).join(" ").trim() ||
      row.email;
    return { id: row.id, label: row.email ? `${name} · ${row.email}` : name };
  });

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
          <p className="text-muted-foreground mt-1">{t("description")}</p>
        </div>
        <Button variant="outline" render={<Link href="/dashboard/invoices" />}>
          {t("back")}
        </Button>
      </div>

      {options.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {t("noCustomers")}{" "}
          <Link href="/dashboard/customers" className="underline underline-offset-2">
            {t("toCustomers")}
          </Link>
        </p>
      ) : (
        <NewInvoiceForm
          customers={options}
          products={productRows.map((row) => ({ id: row.id, label: row.name, unitPrice: Number(row.price) }))}
          currency={store.settings?.currency ?? "CHF"}
        />
      )}
    </div>
  );
};

export default NewInvoicePage;
