import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openPath, openToAccount, openToAccounts } from '../src/core/http/maintenance-paths'

// Engrami keeps the whole site closed during maintenance, but a signed-in visitor can always sign
// out (an administrator who is also a visitor of the site would otherwise never reach the
// administration's sign-in): `maintenance.accountPaths` of site.config.json.

void test('during maintenance, signing out stays open to a signed-in account only', () => {
  assert.deepEqual(openToAccounts, ['/api/auth/sign-out'])
  assert.equal(openToAccount('/api/auth/sign-out', true), true)
  assert.equal(openToAccount('/api/auth/sign-out', false), false)
  for (const path of ['/api/auth/sign-in/magic-link', '/api/auth/get-session', '/fr/compte'])
    assert.equal(openToAccount(path, true), false, path)
  // Nothing is open to visitors without an account.
  for (const path of ['/api/auth/sign-out', '/fr', '/fr/mentions-legales'])
    assert.equal(openPath(path), false, path)
})
