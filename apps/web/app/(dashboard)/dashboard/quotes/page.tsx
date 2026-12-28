import Link from "next/link";
import { redirect } from "next/navigation";

import { getTranslations } from "next-intl/server";

import { and, asc, eq, sql } from "drizzle-orm";

import { db, reservations } from "@louez/db";
import {
  Badge,
  Card,
  CardContent,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@louez/ui";
import { formatCurrency, isQuoteExpired } from "@louez/utils";

import { getCurrentStore, hasMenuAccess } from "@/lib/store-context";

import { QuoteRowActions } from "./quote-row-actions";

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
// Angebote sind zeitkritisch: eine zwischengespeicherte Frist waere falsch.
// `dynamic = "force-dynamic"` geht dafuer NICHT -- Next 16 lehnt es mit
// `cacheComponents: true` beim Produktionsbau ab (Lint und Typpruefung sehen
// das nicht, nur der Bau). `instant = false` ist der Weg, den das ganze
// Dashboard geht.
export const instant = false;

const QUOTE_LIST_LIMIT = 200;

interface QuoteRow {
  id: string;
  number: string;
  quoteExpiresAt: Date | null;
  totalAmount: string;
  startDate: Date;
  endDate: Date;
  customer: { firstName: string; lastName: string; email: string } | null;
  items: { id: string; quantity: number; productSnapshot: { name: string } }[];
}

/**
 * Der Reiter «Angebote».
 *
 * Ein Angebot ist technisch eine Reservierung mit `status = "quote"`. Seit
 * 17.12.2026 faellt es aus der Buchungsliste heraus und steht hier: offene
 * oben, abgelaufene darunter. Abgelaufene verschwinden ausdruecklich NICHT —
 * an ihnen bleiben beide Wege offen, erneut aussenden und von Hand bestaetigen.
 *
 * «Abgelaufen» ist kein eigener Status, sondern aus `quote_expires_at`
 * gerechnet, an der einen Stelle in @louez/utils. Ohne Frist (Altbestand vor
 * Wanderung 0107) gilt ein Angebot als offen.
 */
const QuotesPage = async () => {
  const store = await getCurrentStore();
  if (!store) redirect("/onboarding");
  // Menuerechte auch serverseitig durchsetzen, nicht nur in der Seitenleiste.
  if (!(await hasMenuAccess("quotes"))) redirect("/dashboard");

  const [t, liste] = await Promise.all([
    getTranslations("dashboard.quotes"),
    // v3: die Listenfunktion des Dashboards kennt keine Angebots-Reihenfolge;
    // hier direkt, offene (frueheste Frist zuerst), Angebote ohne Frist am Ende.
    db.query.reservations.findMany({
      where: and(eq(reservations.storeId, store.id), eq(reservations.status, "quote")),
      orderBy: [sql`${reservations.quoteExpiresAt} IS NULL`, asc(reservations.quoteExpiresAt)],
      limit: QUOTE_LIST_LIMIT,
      columns: {
        id: true,
        number: true,
        quoteExpiresAt: true,
        totalAmount: true,
        startDate: true,
        endDate: true,
      },
      with: {
        customer: { columns: { firstName: true, lastName: true, email: true } },
        items: { columns: { id: true, quantity: true, productSnapshot: true } },
      },
    }),
  ]);

  const waehrung = store.settings?.currency ?? "CHF";
  const jetzt = new Date();
  const zeilen = liste as QuoteRow[];
  const offen = zeilen.filter(
    (zeile) => !isQuoteExpired({ status: "quote", quoteExpiresAt: zeile.quoteExpiresAt }, jetzt),
  );
  const abgelaufen = zeilen.filter((zeile) =>
    isQuoteExpired({ status: "quote", quoteExpiresAt: zeile.quoteExpiresAt }, jetzt),
  );

  const datum = new Intl.DateTimeFormat("de-CH", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: store.settings?.timezone ?? "Europe/Zurich",
  });
  const tag = new Intl.DateTimeFormat("de-CH", {
    dateStyle: "short",
    timeZone: store.settings?.timezone ?? "Europe/Zurich",
  });

  // Zellinhalte stehen einmal hier und werden von Tabelle UND Handy-Liste benutzt.
  const kundenName = (zeile: QuoteRow) =>
    zeile.customer
      ? `${zeile.customer.firstName} ${zeile.customer.lastName}`
      : t("customerUnknown");
  const artikel = (zeile: QuoteRow) =>
    zeile.items.map((item) => item.productSnapshot.name).join(", ");
  const zeitraum = (zeile: QuoteRow) => `${tag.format(zeile.startDate)} – ${tag.format(zeile.endDate)}`;
  const frist = (zeile: QuoteRow) =>
    zeile.quoteExpiresAt ? (
      datum.format(zeile.quoteExpiresAt)
    ) : (
      <Badge variant="submitted">{t("noDeadline")}</Badge>
    );
  const summe = (zeile: QuoteRow) =>
    formatCurrency(Number.parseFloat(zeile.totalAmount), waehrung);

  const tabelle = (gruppe: QuoteRow[], istAbgelaufen: boolean) => (
    <>
      {/* Elvis 19.12.2026: Auf dem Handy war die Tabelle abgeschnitten, Frist, Gesamt und
          Aktionen lagen ausserhalb des Bildschirms. Unter md darum eine Liste mit allen
          Angaben; die Karte fuehrt wie die Tabellenzeile zur Buchung. */}
      <ul className="divide-y md:hidden">
        {gruppe.map((zeile) => (
          <li
            key={zeile.id}
            className={istAbgelaufen ? "space-y-2 p-4 opacity-70" : "space-y-2 p-4"}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <Link
                  href={`/dashboard/reservations/${zeile.id}`}
                  className="font-medium tabular-nums hover:underline"
                >
                  #{zeile.number}
                </Link>
                <p className="truncate">{kundenName(zeile)}</p>
              </div>
              <p className="shrink-0 text-right font-semibold tabular-nums">{summe(zeile)}</p>
            </div>
            <p className="text-sm text-muted-foreground">{artikel(zeile)}</p>
            <p className="text-sm tabular-nums text-muted-foreground">{zeitraum(zeile)}</p>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex flex-wrap items-center gap-1.5 text-sm tabular-nums text-muted-foreground">
                <span>{istAbgelaufen ? t("expiredAt") : t("expiresAt")}:</span>
                {frist(zeile)}
              </p>
              <QuoteRowActions reservationId={zeile.id} expired={istAbgelaufen} />
            </div>
          </li>
        ))}
      </ul>
      <div className="hidden md:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("number")}</TableHead>
              <TableHead>{t("customer")}</TableHead>
              <TableHead>{t("items")}</TableHead>
              <TableHead>{t("period")}</TableHead>
              <TableHead>{istAbgelaufen ? t("expiredAt") : t("expiresAt")}</TableHead>
              <TableHead className="text-right">{t("total")}</TableHead>
              <TableHead className="text-right">{t("actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {gruppe.map((zeile) => (
              <TableRow key={zeile.id} className={istAbgelaufen ? "opacity-70" : undefined}>
                <TableCell className="font-medium tabular-nums">
                  <Link href={`/dashboard/reservations/${zeile.id}`} className="hover:underline">
                    #{zeile.number}
                  </Link>
                </TableCell>
                <TableCell>{kundenName(zeile)}</TableCell>
                <TableCell className="max-w-56 truncate">{artikel(zeile)}</TableCell>
                <TableCell className="whitespace-nowrap tabular-nums">{zeitraum(zeile)}</TableCell>
                <TableCell className="whitespace-nowrap tabular-nums">{frist(zeile)}</TableCell>
                <TableCell className="text-right tabular-nums">{summe(zeile)}</TableCell>
                <TableCell className="text-right">
                  <QuoteRowActions reservationId={zeile.id} expired={istAbgelaufen} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("subtitle", { hours: 24 })}
        </p>
      </div>

      <section className="flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-medium">{t("openTitle")}</h2>
          <Badge variant="submitted">{offen.length}</Badge>
        </div>
        <Card>
          <CardContent className="p-0">
            {offen.length === 0 ? (
              <p className="p-6 text-sm text-muted-foreground">{t("openEmpty")}</p>
            ) : (
              tabelle(offen, false)
            )}
          </CardContent>
        </Card>
      </section>

      <section className="flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-medium">{t("expiredTitle")}</h2>
          <Badge variant="expired">{abgelaufen.length}</Badge>
        </div>
        <Card>
          <CardContent className="p-0">
            {abgelaufen.length === 0 ? (
              <p className="p-6 text-sm text-muted-foreground">{t("expiredEmpty")}</p>
            ) : (
              tabelle(abgelaufen, true)
            )}
          </CardContent>
        </Card>
      </section>

      {zeilen.length >= QUOTE_LIST_LIMIT ? (
        <p className="text-sm text-muted-foreground">
          {t("limitNote", { limit: QUOTE_LIST_LIMIT })}
        </p>
      ) : null}
    </div>
  );
};

export default QuotesPage;
