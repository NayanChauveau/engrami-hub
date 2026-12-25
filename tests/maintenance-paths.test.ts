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

/** The starter's own settings (its site.config.json): a site from it keeps them or changes them. */
const STARTER_OPEN = [
  '/api/auth',
  '/api/commerce',
  '/compte',
  '/commande',
  '/mentions-legales',
  '/legal-notice',
  '/confidentialite',
  '/privacy',
  '/conditions-generales-de-vente',
  '/terms-of-sale',
]

void test('maintenance: with the starter’s settings, signing in, the account, the order and the legal pages stay open', () => {
  for (const path of [
    '/api/auth/get-session',
    '/api/commerce/access',
    '/api/commerce/simulate',
    '/fr/compte/connexion',
    '/fr/commande/acces',
    '/fr/mentions-legales',
  ])
    assert.equal(openPath(path, STARTER_OPEN), true, path)
  assert.equal(openPath('/fr', STARTER_OPEN), false, 'the home page stays closed')
  // The rest of the API is no visitor's: it opens to a signed-in account (accountPaths).
  assert.equal(openPath('/api/addresses', STARTER_OPEN), false)
  assert.equal(openToAccount('/api/addresses', true, ['/api']), true)
})

void test('maintenance: a site without openPaths keeps everything closed, sign-in and legal pages too (point 7)', () => {
  // A site kept closed (only accountPaths, for sign-out) simply lists nothing in openPaths.
  for (const path of [
    '/api/auth/get-session',
    '/fr/compte/connexion',
    '/fr/mentions-legales',
    '/fr',
  ])
    assert.equal(openPath(path, []), false, path)
  assert.equal(openToAccount('/api/auth/sign-out', true, ['/api/auth/sign-out']), true)
  assert.equal(openToAccount('/api/auth/get-session', true, ['/api/auth/sign-out']), false)
})

void test('maintenance: whatever a site opens, never the whole site nor the whole API to a visitor', () => {
  assert.ok(!openDuringMaintenance.includes('/'), 'never the whole site')
  assert.ok(!openDuringMaintenance.includes('/api'), 'never the whole API to a visitor')
  assert.ok(Array.isArray(openToAccounts))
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
