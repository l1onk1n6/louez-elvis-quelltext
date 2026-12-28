import type { MemberRole } from './permissions'

/**
 * Elvis: Menuerechte je Mitglied (`store_members.menu_permissions`, Wanderung
 * 0086). Eine Regel fuer alle Stellen -- Seitenleiste, Seiten, oRPC-Prozeduren,
 * REST/MCP mit API-Schluessel oder OAuth --, damit Anzeige und Sperre nie
 * auseinanderlaufen. Frueher (elvis.9) sperrte nur die Seite; die
 * Prozeduren waren offen.
 */
export const TEAM_MENU_KEYS = [
  'home',
  'reservations',
  'quotes',
  'fastTrack',
  'stammkundenmiete',
  'customers',
  'invoices',
  'aiAssistant',
  'products',
  'visibility',
  'analytics',
  'team',
  'settings',
] as const

export type TeamMenuKey = (typeof TEAM_MENU_KEYS)[number]

/** Was ein Mitglied ohne gesetzte Rechte sieht. */
export const MEMBER_DEFAULT_MENUS: readonly TeamMenuKey[] = ['home', 'reservations']

/**
 * Was die Rolle `member` nie bekommt, auch wenn es gespeichert ist: die
 * Seitenleiste von elvis.9 hat beides fuer Mitglieder immer ausgeblendet;
 * die Sperre folgt jetzt der Anzeige statt umgekehrt.
 */
export const MEMBER_NEVER_MENUS: readonly TeamMenuKey[] = ['analytics', 'settings']

function isFullAccessRole(role: MemberRole): boolean {
  return role === 'owner' || role === 'admin' || role === 'platform_admin'
}

/**
 * Die sichtbaren Menuepunkte, oder `null` fuer alle (owner, admin,
 * Plattform-Personal). Unbekannte Rollen sehen nichts.
 */
export function visibleMenuKeys(
  role: MemberRole | null | undefined,
  menuPermissions: readonly string[] | null | undefined,
): readonly string[] | null {
  if (!role) return []
  if (isFullAccessRole(role)) return null
  if (role !== 'member') return []
  const stored = Array.isArray(menuPermissions) ? menuPermissions : MEMBER_DEFAULT_MENUS
  return stored.filter((key) => !MEMBER_NEVER_MENUS.includes(key as TeamMenuKey))
}

/** Ob die Rolle mit diesen Rechten einen der Menuepunkte benutzen darf. */
export function hasMenuKeyAccess(
  role: MemberRole | null | undefined,
  menuPermissions: readonly string[] | null | undefined,
  ...menuKeys: readonly string[]
): boolean {
  const visible = visibleMenuKeys(role, menuPermissions)
  if (visible === null) return true
  return menuKeys.some((key) => visible.includes(key))
}
