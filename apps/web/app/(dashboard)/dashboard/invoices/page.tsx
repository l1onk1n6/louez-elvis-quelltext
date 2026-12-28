import Link from "next/link";
import { redirect } from "next/navigation";

import { getTranslations } from "next-intl/server";
import { Download } from "lucide-react";

import {
  Badge,
  Button,
  Card,
  CardContent,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@louez/ui";
import { formatCurrency } from "@louez/utils";

import {
  buildInvoiceList,
  resolveInvoicePeriod,
  summarizeInvoiceList,
  toCents,
} from "@/lib/invoicing/invoice-list";
import {
  daysSinceIssue,
  transferReminderDue,
} from "@/lib/invoicing/open-transfer";
import { getCurrentStore, hasMenuAccess } from "@/lib/store-context";
import { formatStoreDate } from "@/lib/utils/store-date";

import { MarkPaidButton } from "./mark-paid-button";
import { getStoreInvoices, INVOICE_LIST_LIMIT } from "./queries";

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const instant = false;

type InvoicesPageProps = {
  searchParams: Promise<{ from?: string; to?: string; filter?: string }>;
};

/** formatCurrency erwartet eine Zahl; die Datenbank liefert Zeichenketten. */
const franken = (cents: number, currency: string | null) =>
  formatCurrency(cents / 100, currency ?? "CHF");
const betrag = (value: string, currency: string) => formatCurrency(toCents(value) / 100, currency);

/**
 * Der Reiter «Rechnungen»: alle Ausgangsbelege an einem Ort.
 *
 * Vorher lagen sie nur innerhalb der jeweiligen Buchung und im Export unter
 * Einstellungen -- wer den Ueberblick wollte, musste Buchungen durchklicken.
 * Diese Seite liest nur; erzeugt, geaendert oder geloescht wird hier nichts,
 * damit die fortlaufende Nummernreihe unberuehrt bleibt.
 */
const InvoicesPage = async ({ searchParams }: InvoicesPageProps) => {
  const store = await getCurrentStore();
  if (!store) redirect("/onboarding");
  // SICHERHEIT 17.12.2026: Menuerechte auch serverseitig durchsetzen, nicht nur in der
  // Seitenleiste. Die Korrektur vom 01.12. hatte diese Seite ausgelassen.
  if (!(await hasMenuAccess("invoices"))) redirect("/dashboard");


  const [t, params] = await Promise.all([getTranslations("dashboard.invoices"), searchParams]);
  // v3 (Stefan 22.12.2026): «Offene Überweisungen» -- alle offenen Rechnungen mit Zahlungsart
  // Banküberweisung, unabhängig vom Zeitraum (eine Forderung vom Vorjahr ist genauso offen),
  // mit Tagen seit dem Rechnungsdatum und dem Hinweis «Erinnerung senden» ab 10 Tagen.
  const nurUeberweisungen = params.filter === "open-transfers";
  const period = resolveInvoicePeriod({ from: params.from, to: params.to }, new Date());
  const { rows, truncated } = nurUeberweisungen
    ? await getStoreInvoices(store.id, "2000-01-01", "2999-12-31")
    : await getStoreInvoices(store.id, period.from, period.to);
  const alle = buildInvoiceList(rows);
  const entries = nurUeberweisungen
    ? alle.filter((entry) => entry.settlement === "open" && entry.paymentMethod === "transfer")
    : alle;
  const totals = summarizeInvoiceList(entries);
  const heute = formatStoreDate(new Date(), store.settings?.timezone, "yyyy-MM-dd", "en");
  const offenSeit = (entry: (typeof entries)[number]) => {
    if (entry.settlement !== "open" || entry.paymentMethod !== "transfer") return null;
    const days = daysSinceIssue(entry.issueDate, heute);
    return (
      <span className="flex flex-wrap items-center gap-2 text-xs" data-open-transfer-days={days}>
        <span className="text-muted-foreground tabular-nums">{t("openTransferDays", { days })}</span>
        {transferReminderDue(days) ? (
          <Link
            href={`/dashboard/reservations/${entry.reservationId}`}
            className="text-destructive underline underline-offset-2"
            title={t("openTransferReminderHint", { days })}
            data-transfer-reminder="due"
          >
            {t("openTransferReminder")}
          </Link>
        ) : null}
      </span>
    );
  };

  const settlement = (entry: (typeof entries)[number]) =>
    entry.settlement === "open" ? (
      <span className="flex items-center gap-2">
        <Badge variant="secondary">{t("open")}</Badge>
        {entry.paymentId ? <MarkPaidButton paymentId={entry.paymentId} /> : null}
        {offenSeit(entry)}
      </span>
    ) : entry.settlement === "paid" ? (
      <span className="text-muted-foreground text-sm">{t("paid")}</span>
    ) : entry.settlement === "refunded" ? (
      // Weder offen noch bezahlt: das Geld war da und ist
      // zurueckgegangen. Ein Strich wuerde das verschweigen.
      <Badge variant="outline" title={t("refundedHint")}>
        {t("refunded")}
      </Badge>
    ) : (
      <span className="text-muted-foreground text-sm">—</span>
    );

  const download = (entry: (typeof entries)[number]) =>
    entry.pdfHref ? (
      <Button
        size="sm"
        variant="ghost"
        aria-label={t("downloadAria", {
          type: entry.type === "credit_note" ? "creditNote" : "invoice",
          number: entry.number,
        })}
        render={
          <a href={entry.pdfHref} target="_blank" rel="noopener noreferrer" />
        }
      >
        <Download className="h-4 w-4" aria-hidden="true" />
        {t("download")}
      </Button>
    ) : (
      <span className="text-muted-foreground text-sm">{t("noPdf")}</span>
    );

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
          <p className="text-muted-foreground mt-1">{t("description")}</p>
        </div>
        <span className="flex flex-wrap gap-2">
          <Button variant="outline" render={<Link href="/dashboard/settings/export" />}>
            {t("exportLink")}
          </Button>
          <Button render={<Link href="/dashboard/invoices/new" />}>{t("newInvoice")}</Button>
        </span>
      </div>

      <Card>
        <CardContent className="pt-6">
          <form method="get" className="flex flex-wrap items-end gap-4">
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-muted-foreground">{t("from")}</span>
              <input
                type="date"
                name="from"
                defaultValue={period.from}
                className="border-input bg-background h-9 rounded-md border px-3"
              />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-muted-foreground">{t("to")}</span>
              <input
                type="date"
                name="to"
                defaultValue={period.to}
                className="border-input bg-background h-9 rounded-md border px-3"
              />
            </label>
            <Button type="submit">{t("apply")}</Button>
            <span className="ml-auto flex flex-wrap gap-2">
              <Button
                variant={nurUeberweisungen ? "outline" : "secondary"}
                render={<Link href="/dashboard/invoices" />}
              >
                {t("allInvoices")}
              </Button>
              <Button
                variant={nurUeberweisungen ? "secondary" : "outline"}
                data-filter="open-transfers"
                render={<Link href="/dashboard/invoices?filter=open-transfers" />}
              >
                {t("openTransfers")}
              </Button>
            </span>
          </form>
        </CardContent>
      </Card>

      {entries.length === 0 ? (
        <Card>
          <CardContent className="text-muted-foreground py-10 text-center">
            {nurUeberweisungen ? t("openTransfersEmpty") : t("empty")}
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Elvis 19.12.2026: Auf dem Handy zeigte die Tabelle nur Nummer und Datum,
              alles andere lag rechts ausserhalb und war nur durch Zoomen oder seitliches
              Wischen zu erreichen. Unter md darum eine Liste mit allen Angaben. */}
          <ul className="space-y-3 md:hidden">
            {entries.map((entry) => (
              <li key={entry.id}>
                <Card>
                  <CardContent className="space-y-2 pt-4 pb-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-medium">
                          {entry.number}
                          {entry.type === "credit_note" ? (
                            <Badge variant="secondary" className="ml-2">
                              {t("creditNote")}
                            </Badge>
                          ) : null}
                        </p>
                        <p className="text-muted-foreground text-sm tabular-nums">
                          {entry.issueDate}
                          {entry.reservationNumber ? (
                            <>
                              {" · "}
                              <Link
                                href={`/dashboard/reservations/${entry.reservationId}`}
                                className="underline underline-offset-2"
                              >
                                {entry.reservationNumber}
                              </Link>
                            </>
                          ) : null}
                        </p>
                      </div>
                      <p className="shrink-0 text-right">
                        <span className="block font-semibold tabular-nums">
                          {betrag(entry.totalInclTax, entry.currency)}
                        </span>
                        <span className="text-muted-foreground block text-xs tabular-nums">
                          {t("columns.vat")} {betrag(entry.totalTax, entry.currency)}
                        </span>
                      </p>
                    </div>
                    <p className="truncate">{entry.customerName ?? "—"}</p>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>{settlement(entry)}</div>
                      <div>{download(entry)}</div>
                    </div>
                  </CardContent>
                </Card>
              </li>
            ))}
          </ul>
        <Card className="hidden md:block">
          <CardContent className="pt-6">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("columns.number")}</TableHead>
                  <TableHead>{t("columns.date")}</TableHead>
                  <TableHead>{t("columns.customer")}</TableHead>
                  <TableHead>{t("columns.reservation")}</TableHead>
                  <TableHead>{t("columns.settlement")}</TableHead>
                  <TableHead className="text-right">{t("columns.net")}</TableHead>
                  <TableHead className="text-right">{t("columns.vat")}</TableHead>
                  <TableHead className="text-right">{t("columns.gross")}</TableHead>
                  <TableHead className="text-right">{t("columns.pdf")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {entries.map((entry) => (
                  <TableRow key={entry.id}>
                    <TableCell className="font-medium">
                      {entry.number}
                      {entry.type === "credit_note" ? (
                        <Badge variant="secondary" className="ml-2">
                          {t("creditNote")}
                        </Badge>
                      ) : null}
                    </TableCell>
                    <TableCell className="tabular-nums">{entry.issueDate}</TableCell>
                    <TableCell>{entry.customerName ?? "—"}</TableCell>
                    <TableCell>
                      {entry.reservationNumber ? (
                        <Link
                          href={`/dashboard/reservations/${entry.reservationId}`}
                          className="underline-offset-2 hover:underline"
                        >
                          {entry.reservationNumber}
                        </Link>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell>{settlement(entry)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {betrag(entry.totalExclTax, entry.currency)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {betrag(entry.totalTax, entry.currency)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {betrag(entry.totalInclTax, entry.currency)}
                    </TableCell>
                    <TableCell className="text-right">{download(entry)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
        </>
      )}

      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-4 pt-6 text-sm">
          <span className="text-muted-foreground">
            {t("summary", {
              count: totals.count,
              invoices: totals.invoiceCount,
              creditNotes: totals.creditNoteCount,
            })}
          </span>
          <span className="flex flex-wrap items-center gap-6">
            {totals.openCount > 0 ? (
              <span>
                {t("totalOpen", { count: totals.openCount })}{" "}
                <strong className="tabular-nums">
                  {franken(totals.openInclTaxCents, totals.currency)}
                </strong>
              </span>
            ) : null}
            <span>
              {t("totalVat")}{" "}
              <strong className="tabular-nums">{franken(totals.netTaxCents, totals.currency)}</strong>
            </span>
            <span>
              {t("totalGross")}{" "}
              <strong className="tabular-nums">
                {franken(totals.netInclTaxCents, totals.currency)}
              </strong>
            </span>
          </span>
        </CardContent>
      </Card>

      {/* Offen benennen statt stillschweigend weglassen. */}
      {totals.missingPdfCount > 0 ? (
        <p className="text-muted-foreground text-sm">
          {t("missingPdf", { count: totals.missingPdfCount })}
        </p>
      ) : null}
      {truncated ? (
        <p className="text-muted-foreground text-sm">{t("truncated", { limit: INVOICE_LIST_LIMIT })}</p>
      ) : null}
    </div>
  );
};

export default InvoicesPage;
