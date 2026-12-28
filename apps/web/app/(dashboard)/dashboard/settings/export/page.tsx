import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";

import { SettingsPageShell } from "@/components/dashboard/settings-page-shell";
import { canExportInvoices } from "@/lib/export/types";
import { getCurrentStore } from "@/lib/store-context";
import { CsvImportCard } from "./csv-import-card";
import { ExportForm } from "./export-form";
import { InvoiceExportCard } from "./invoice-export-card";

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const instant = false;

export default async function ExportSettingsPage() {
  const store = await getCurrentStore();

  if (!store) {
    redirect("/onboarding");
  }

  const t = await getTranslations("dashboard.settings");

  return (
    <SettingsPageShell title={t("export.title")} description={t("export.description")}>
      {/* Elvis: Rechnungen und Gutschriften fuer den Treuhaender (elvis.13), nur Inhaber/Admin. */}
      {canExportInvoices(store.role) ? <InvoiceExportCard /> : null}
      <ExportForm timezone={store.settings?.timezone} />
      {/* Elvis (elvis.13): Kunden und Mietobjekte aus einer CSV-Datei, /api/import (manage_settings). */}
      <CsvImportCard />
    </SettingsPageShell>
  );
}
