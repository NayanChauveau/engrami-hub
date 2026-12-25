// src/core/http/maintenance-paths.ts: what stays open while the site is in maintenance.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  openDuringMaintenance,
  openPath,
  openToAccount,
  openToAccounts,
} from '../src/core/http/maintenance-paths'

void test('maintenance: the shop window closed, what a buyer or an app reaches open', () => {
  const open = ['/api', '/compte', '/oeuvres/*/cartel']
  // Closed: the home page, any page not listed, an unknown path.
  for (const path of ['/fr', '/en', '/', '/fr/oeuvres/12', '/fr/artistes/lea', null, ''])
    assert.equal(openPath(path, open), false, String(path))
  // Open: a listed path, what is under it, in either language, with `*` for one segment.
  for (const path of [
    '/api/artists/me',
    '/fr/compte',
    '/en/compte/connexion',
    '/fr/oeuvres/12/cartel',
  ])
    assert.equal(openPath(path, open), true, path)
  // A prefix of a segment is not that segment.
  assert.equal(openPath('/fr/comptes-anciens', open), false)
  assert.equal(openPath('/apis', open), false)
})

void test('maintenance: by default, signing in, the account, the order and the legal pages stay open', () => {
  for (const path of [
    '/api/auth/get-session',
    '/api/commerce/access',
    '/api/commerce/simulate',
    '/fr/compte/connexion',
    '/fr/commande/acces',
  ])
    assert.equal(openPath(path), true, path)
  assert.equal(openPath('/fr/mentions-legales'), true)
  assert.equal(openPath('/fr'), false, 'the home page stays closed')
  assert.ok(!openDuringMaintenance.includes('/'), 'never the whole site')
  // The rest of the API is no visitor's: it opens to a signed-in account (accountPaths).
  assert.ok(!openDuringMaintenance.includes('/api'), 'never the whole API to a visitor')
  assert.equal(openPath('/api/addresses'), false)
  assert.equal(openToAccount('/api/addresses', true), true)
  assert.ok(openToAccounts.includes('/api'))
})

void test('maintenance: a path of accountPaths opens to a signed-in account only', () => {
  const accounts = ['/api']
  // Signed in: the path and what is under it, in a language or not.
  for (const path of ['/api/artists/me', '/api/artistes/lea/photo/12', '/fr/api/x'])
    assert.equal(openToAccount(path, true, accounts), true, path)
  // Without an account: closed, whatever the path.
  for (const path of ['/api/artists/me', '/api/artistes/lea/photo/12'])
    assert.equal(openToAccount(path, false, accounts), false, path)
  // Signed in, but not a listed path: closed (a page stays closed to a visitor's account).
  for (const path of ['/fr/artistes/lea', '/apis/x', null, ''])
    assert.equal(openToAccount(path, true, accounts), false, String(path))
  assert.equal(openToAccount('/api/x', true, []), false, 'nothing listed, nothing opened')
})
