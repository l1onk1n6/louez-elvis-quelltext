import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { hasMenuKeyAccess, visibleMenuKeys } from './menu-access'
import { hasPermission } from './permissions'

describe('Elvis-Menuerechte', () => {
  it('owner, admin und Plattform-Personal sehen alles', () => {
    for (const role of ['owner', 'admin', 'platform_admin'] as const) {
      assert.equal(visibleMenuKeys(role, ['home']), null)
      assert.equal(hasMenuKeyAccess(role, ['home'], 'analytics'), true)
    }
  })

  it('admin hat dieselben Rollenrechte wie owner', () => {
    for (const permission of [
      'read',
      'write',
      'delete',
      'manage_members',
      'manage_settings',
      'manage_roles',
      'manage_menu',
    ] as const) {
      assert.equal(hasPermission('admin', permission), true)
    }
    assert.equal(hasPermission('member', 'manage_settings'), false)
  })

  it('Mitglied ohne gesetzte Rechte sieht nur Start und Reservierungen', () => {
    assert.deepEqual(visibleMenuKeys('member', null), ['home', 'reservations'])
    assert.equal(hasMenuKeyAccess('member', null, 'customers'), false)
    assert.equal(hasMenuKeyAccess('member', null, 'reservations'), true)
  })

  it('Mitglied bekommt Statistik und Einstellungen nie, auch gespeichert nicht', () => {
    const stored = ['home', 'customers', 'analytics', 'settings']
    assert.deepEqual(visibleMenuKeys('member', stored), ['home', 'customers'])
    assert.equal(hasMenuKeyAccess('member', stored, 'analytics'), false)
    assert.equal(hasMenuKeyAccess('member', stored, 'settings'), false)
  })

  it('mehrere Schluessel: einer genuegt', () => {
    assert.equal(hasMenuKeyAccess('member', ['reservations'], 'customers', 'reservations'), true)
    assert.equal(hasMenuKeyAccess('member', [], 'customers', 'reservations'), false)
  })

  it('ohne Rolle oder mit unbekannter Rolle: nichts', () => {
    assert.equal(hasMenuKeyAccess(null, null, 'home'), false)
    assert.equal(hasMenuKeyAccess('gast' as never, null, 'home'), false)
  })
})
