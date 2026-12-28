export type Permission =
  | 'read'
  | 'write'
  | 'delete'
  | 'manage_members'
  | 'manage_settings'
  | 'manage_roles'
  | 'manage_menu'

/**
 * Elvis: `admin` (Wanderung 0086/0090) hat dieselben Rechte wie `owner`, ist
 * aber kein Inhaber (zaehlt nicht als letzter Inhaber, besitzt den Laden
 * nicht). Ohne diesen Eintrag haette v3 Administratoren gar keine Rechte
 * gegeben (`hasPermission('admin', …) === false`).
 */
export type MemberRole = 'owner' | 'admin' | 'member' | 'platform_admin'

const ALL_PERMISSIONS: Permission[] = [
  'read',
  'write',
  'delete',
  'manage_members',
  'manage_settings',
  'manage_roles',
  'manage_menu',
]

const ROLE_PERMISSIONS: Record<MemberRole, Permission[]> = {
  owner: ALL_PERMISSIONS,
  admin: ALL_PERMISSIONS,
  member: ['read', 'write'],
  platform_admin: ALL_PERMISSIONS,
}

export function hasPermission(
  role: MemberRole,
  permission: Permission,
): boolean {
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false
}
