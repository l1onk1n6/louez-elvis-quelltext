import { redirect } from "next/navigation";
import { getCurrentStore, hasMenuAccess, hasPermission } from "@/lib/store-context";
import { getStammkundenmieteOptions } from "./actions";
import { StammkundenmieteForm } from "./form";
import { StammkundenmieteJourneyList } from "./journey-list";
export const instant = false;
export default async function StammkundenmietePage() {
  const store = await getCurrentStore();
  if (!store) redirect("/onboarding");
  if (!hasPermission(store.role, "write")) redirect("/dashboard");
  // SICHERHEIT 29.11.2026: Menuerechte auch serverseitig durchsetzen.
  if (!(await hasMenuAccess("stammkundenmiete"))) redirect("/dashboard");
  const options = await getStammkundenmieteOptions();
  return <main className="mx-auto max-w-4xl space-y-6 p-4 sm:p-8"><header><h1 className="text-2xl font-semibold">Selbstmiete</h1><p className="text-muted-foreground">Für Kunden, die das Fahrzeug ohne Sie abholen und zurückbringen. Sie bereiten die Miete vor, alles Weitere erledigt der Kunde über einen persönlichen Link auf seinem Handy.</p><ol className="mt-3 list-decimal space-y-1 pl-5 text-sm text-muted-foreground"><li>Kunde, Fahrzeug und Zeitraum wählen und den Link erstellen.</li><li>Den Link per WhatsApp, SMS oder Mail an den Kunden senden.</li><li>Bei der Abholung unterschreibt der Kunde den Mietvertrag, fotografiert das Fahrzeug und trägt den Kilometerstand ein.</li><li>Verlängern und zurückgeben geht über denselben Link, wieder mit Fotos und Kilometerstand.</li></ol></header><StammkundenmieteForm customers={options.customers} products={options.products} storeId={store.id} timezone={store.settings?.timezone ?? "Europe/Zurich"} /><StammkundenmieteJourneyList journeys={options.journeys} /></main>;
}
