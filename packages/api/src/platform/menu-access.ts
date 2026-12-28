import { db, storeMembers } from "@louez/db";
import { hasMenuKeyAccess, visibleMenuKeys, type MemberRole } from "@louez/utils";
import { and, eq } from "drizzle-orm";

import type { ApiDomain, ProcedureScope } from "./permissions";

/**
 * Elvis: Menuerechte (`store_members.menu_permissions`) auf allen Zugaengen
 * der API -- Dashboard-Sitzung (rpc), REST mit API-Schluessel, MCP mit
 * Schluessel oder OAuth, der Assistent. Stefans Entscheid 11: keine
 * Rechteausweitung ueber die API. Ein Schluessel oder eine Verbindung handelt
 * immer mit den Rechten des Mitglieds, das sie erstellt hat, und zwar mit
 * denen ZUR ANFRAGEZEIT: entzieht der Inhaber einem Mitglied ein Menue, verliert
 * auch dessen Schluessel den Bereich beim naechsten Aufruf.
 *
 * Welcher Menuepunkt einen Bereich freigibt. Lesen ist bei Kunden, Produkten
 * und Kategorien auch mit «Reservierungen» erlaubt, weil die
 * Reservierungsmaske Kunden und Produkte auswaehlt und anzeigt -- ein
 * Mitglied sieht dort ohnehin, was die Prozedur liefert. Schreiben braucht
 * immer den eigenen Menuepunkt.
 */
const DOMAIN_MENUS: Record<ApiDomain, { read: readonly string[]; write: readonly string[] } | null> = {
  reservations: { read: ["reservations", "quotes"], write: ["reservations", "quotes"] },
  payments: { read: ["reservations", "quotes", "invoices"], write: ["reservations"] },
  customers: { read: ["customers", "reservations"], write: ["customers"] },
  products: { read: ["products", "reservations"], write: ["products"] },
  categories: { read: ["products", "reservations"], write: ["products"] },
  analytics: { read: ["analytics"], write: ["analytics"] },
  team: { read: ["team"], write: ["team"] },
  settings: { read: ["*"], write: ["settings"] },
  online_store: { read: ["*"], write: ["settings", "visibility"] },
  integrations: { read: ["*"], write: ["settings"] },
  billing: { read: ["settings"], write: ["settings"] },
  // Konto-Bereich (Laeden anlegen, auflisten): keine Ladenrechte.
  stores: null,
};

/**
 * Die Menuepunkte, von denen einer einen Bereich auf dieser Stufe freigibt;
 * `null`, wenn der Bereich nicht an Menuerechte gebunden ist. `"*"` heisst:
 * irgendein Menuepunkt genuegt -- das sind die Lesezugriffe auf
 * Einstellungen, die jede Seite als Rahmen braucht (Waehrung, Zeitzone,
 * Ladenzustand); was davon heikel ist, verlangt zusaetzlich die Rolle
 * `manage_settings`, die ein Mitglied nie hat.
 */
export function menuKeysFor(domain: ApiDomain, level: "read" | "write"): readonly string[] | null {
  return DOMAIN_MENUS[domain]?.[level] ?? null;
}

/** Ob die Menuerechte einen Bereich auf dieser Stufe freigeben. */
export function menuAllowsDomain(
  role: MemberRole,
  menuPermissions: readonly string[] | null,
  domain: ApiDomain,
  level: "read" | "write",
): boolean {
  const keys = menuKeysFor(domain, level);
  if (keys === null) return true;
  if (keys.includes("*")) {
    const visible = visibleMenuKeys(role, menuPermissions);
    return visible === null || visible.length > 0;
  }
  return hasMenuKeyAccess(role, menuPermissions, ...keys);
}

/**
 * Ob die Menuerechte eine Prozedur freigeben: ihr Bereich, oder einer der
 * `anyOf`-Bereiche (die Prozedur prueft dann jeden Datensatz selbst gegen
 * die Rolle; die Menuerechte grenzen das zusaetzlich nicht weiter ein).
 */
export function menuAllowsScope(
  role: MemberRole,
  menuPermissions: readonly string[] | null,
  scope: ProcedureScope,
): boolean {
  const domains = [scope.domain, ...(scope.anyOf ?? [])];
  return domains.some((domain) => menuAllowsDomain(role, menuPermissions, domain, scope.level));
}

/** Die gespeicherten Menuerechte eines Mitglieds, frisch aus der Datenbank. */
export async function readMenuPermissions(storeId: string, userId: string): Promise<string[] | null> {
  const [row] = await db
    .select({ menuPermissions: storeMembers.menuPermissions })
    .from(storeMembers)
    .where(and(eq(storeMembers.storeId, storeId), eq(storeMembers.userId, userId)))
    .limit(1);
  const value = row?.menuPermissions;
  return Array.isArray(value) ? value : null;
}

/**
 * Router-Abschnitt der aelteren Dashboard-Prozeduren (`dashboardProcedure`,
 * `procedures.ts`) -> Bereich. Nicht aufgefuehrte Abschnitte sind nicht an
 * Menuerechte gebunden (Benachrichtigungen, Einfuehrung, Empfehlungen).
 */
const DASHBOARD_ROUTER_DOMAINS: Record<string, ApiDomain> = {
  reservations: "reservations",
  reservationDetails: "reservations",
  payments: "payments",
  customers: "customers",
  customerFields: "settings",
  aiAdvisor: "settings",
  integrations: "integrations",
};

/** Bereich und Stufe einer `dashboardProcedure` aus ihrem Pfad, oder null. */
export function dashboardPathScope(path: readonly string[]): ProcedureScope | null {
  const index = path[0] === "dashboard" ? 1 : 0;
  const router = path[index];
  const domain = router ? DASHBOARD_ROUTER_DOMAINS[router] : undefined;
  if (!domain) return null;
  const name = path[path.length - 1] ?? "";
  const reads = /^(get|list|search|fields|form|filter|social|notes|count|poll|preview|summary|read|find|check|load|lookup)/i;
  return { domain, level: reads.test(name) ? "read" : "write" };
}
