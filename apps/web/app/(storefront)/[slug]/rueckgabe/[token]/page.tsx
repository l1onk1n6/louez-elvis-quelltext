import { and, eq } from "drizzle-orm";
import { notFound } from "next/navigation";

import { db, reservations, stores } from "@louez/db";

import { formatStoreDateTime } from "@/lib/email/return-link";
import { isReturnLinkTokenShape } from "@/lib/reservations/return-link-model";
import { isSelfServiceReservation, loadReturnForm, resolveReturnLink } from "@/lib/reservations/return-link.server";

import { ReturnLinkPanel } from "./return-link-panel";

/**
 * Elvis (elvis.19): die Rueckgabe durch den Kunden per Link. Ohne Anmeldung; das Token
 * oeffnet genau eine Buchung eines Ladens. Gezeigt werden nur Buchungsnummer, Fahrzeug und
 * Mietende -- keine Kundendaten, keine anderen Buchungen.
 */
function Shell({ storeName, children }: { storeName: string; children: React.ReactNode }) {
  return (
    <main className="mx-auto max-w-3xl space-y-6 p-4 sm:p-8">
      <header>
        <p className="text-sm text-muted-foreground">{storeName}</p>
        <h1 className="text-2xl font-semibold">Rückgabe</h1>
      </header>
      {children}
    </main>
  );
}

function Notice({ testId, title, children }: { testId: string; title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2 rounded-xl border p-6" data-testid={testId}>
      <h2 className="text-xl font-semibold">{title}</h2>
      <p>{children}</p>
    </section>
  );
}

export default async function ReturnLinkPage({ params }: { params: Promise<{ slug: string; token: string }> }) {
  const { slug, token } = await params;
  if (!isReturnLinkTokenShape(token)) notFound();
  const [store] = await db
    .select({ id: stores.id, name: stores.name, settings: stores.settings })
    .from(stores)
    .where(eq(stores.slug, slug))
    .limit(1);
  if (!store) notFound();

  const resolved = await resolveReturnLink(slug, token);
  if ("invalid" in resolved) {
    return (
      <Shell storeName={store.name}>
        {resolved.invalid === "used" ? (
          <Notice testId="rueckgabe-link-erledigt" title="Rückgabe erfasst">
            Vielen Dank. Ihre Rückgabe ist gespeichert; die Bestätigung mit dem Rückgabeprotokoll erhalten Sie per
            E-Mail.
          </Notice>
        ) : (
          <Notice testId="rueckgabe-link-ungueltig" title="Dieser Link ist nicht mehr gültig">
            Der persönliche Link wurde zurückgezogen oder ist abgelaufen. Bitte wenden Sie sich an {store.name}, wenn
            Sie einen neuen Link benötigen.
          </Notice>
        )}
      </Shell>
    );
  }

  const { link } = resolved;
  const [reservation] = await db
    .select({ number: reservations.number, status: reservations.status, endDate: reservations.endDate })
    .from(reservations)
    .where(and(eq(reservations.id, link.reservationId), eq(reservations.storeId, store.id)))
    .limit(1);
  if (!reservation) notFound();
  if (reservation.status !== "ongoing" || (await isSelfServiceReservation(db, store.id, link.reservationId))) {
    return (
      <Shell storeName={store.name}>
        <Notice testId="rueckgabe-link-abgeschlossen" title="Diese Miete ist abgeschlossen">
          Die Rückgabe wurde bereits erfasst. Bei Fragen wenden Sie sich bitte an {store.name}.
        </Notice>
      </Shell>
    );
  }
  const form = await loadReturnForm(db, store.id, link.reservationId);
  if ("refused" in form) {
    return (
      <Shell storeName={store.name}>
        <Notice testId="rueckgabe-link-nicht-moeglich" title="Rückgabe hier nicht möglich">
          Diese Miete lässt sich nicht online zurückgeben. Bitte wenden Sie sich an {store.name}.
        </Notice>
      </Shell>
    );
  }

  const vehicles = [...new Set(form.sections.map((section) => section.title))].join(", ");
  return (
    <Shell storeName={store.name}>
      <section className="space-y-3 rounded-xl border p-5" data-testid="rueckgabe-link-uebersicht">
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground">Buchung</dt>
            <dd className="font-medium">#{reservation.number}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Fahrzeug</dt>
            <dd className="font-medium">{vehicles}</dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-muted-foreground">Gebuchtes Mietende</dt>
            <dd className="font-medium">{formatStoreDateTime(reservation.endDate, store.settings)}</dd>
          </div>
        </dl>
        <p className="text-sm text-muted-foreground">
          Stellen Sie das Fahrzeug ab, schliessen Sie es ab und erfassen Sie dann die Rückgabe. Es zählt der Zeitpunkt, an
          dem Sie das Protokoll abschicken: mehr als 60 Minuten nach dem Mietende wird jeder angefangene Tag zum
          Tagestarif nachbelastet.
        </p>
      </section>
      <ReturnLinkPanel
        storeSlug={slug}
        token={token}
        requiresOdometer={form.requiresOdometer}
        sections={form.sections}
      />
    </Shell>
  );
}
