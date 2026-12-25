// What another site of the starter gets from `pnpm starter:update` without asking for it: the same
// behaviour as before, unless its site.config.json (or its own slot) asks for the new one.
// Rule of 4 December 2026: « il faut qu'on modifie des trucs qui vont être communs pour tous les
// sites… si certains éléments ne peuvent pas être communs… l'arranger pour que ce soit modifiable ».
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { accountPathsOf, openPath, openToAccount } from '../src/core/http/maintenance-paths'
import { DEFAULT_ADMIN_MENU } from '../src/core/payload/admin-groups'
import {
  closedDespiteUntickedBox,
  maintenanceDescription,
  openToPublic,
  unreadyOpening,
  type SiteSettingsExtension,
} from '../src/core/payload/globals/SiteSettings'
import { severities } from '../scripts/security-scan.mjs'
import { formatMoney } from '../src/core/domain/money'

void test('maintenance: the open paths follow the site’s own languages, not fr and en only', () => {
  assert.equal(openPath('/de/api/x', ['/api'], ['de', 'it']), true)
  assert.equal(openPath('/it/compte', ['/compte'], ['de', 'it']), true)
  // `fr` is no language of this site: a first segment like any other.
  assert.equal(openPath('/fr/api/x', ['/api'], ['de', 'it']), false)
})

void test('maintenance: without accountPaths, a signed-in account that is no tester stays out', () => {
  // A site that never set it: no path opens to a signed-in account, as before.
  assert.deepEqual(accountPathsOf({ maintenance: { openPaths: ['/api'] } }), [])
  assert.deepEqual(accountPathsOf({}), [])
  const none = accountPathsOf({ maintenance: {} })
  assert.equal(openToAccount('/api/x', true, none), false)
  assert.equal(openToAccount('/fr/compte', true, none), false)
  assert.deepEqual(accountPathsOf({ maintenance: { accountPaths: ['/api'] } }), ['/api'])
})

const env = {} as NodeJS.ProcessEnv
const refusesAlways: SiteSettingsExtension = { openingRefusal: () => 'Paiements en mode test.' }

void test('opening: modules refuse it only when the site asks (maintenance.openingChecks)', () => {
  // A site that did not ask opens as before, even with a module that would refuse.
  assert.deepEqual(unreadyOpening({}, [refusesAlways], env), [])
  assert.deepEqual(unreadyOpening({ maintenance: {} }, [refusesAlways], env), [])
  assert.deepEqual(
    unreadyOpening({ maintenance: { openingChecks: false } }, [refusesAlways], env),
    [],
  )
  assert.deepEqual(unreadyOpening({ maintenance: { openingChecks: true } }, [refusesAlways], env), [
    'Paiements en mode test.',
  ])
  // The maintenance box speaks of a refusal only where there is one.
  assert.doesNotMatch(maintenanceDescription(false), /mode test|refusé/)
  assert.match(maintenanceDescription(true), /refusé/)
})

void test('opening: an open site closes again while a module refuses it (Stripe back in test mode)', () => {
  // Audit M4 (3 December 2026): the box only guards the moment it is unticked. A later deploy with
  // STRIPE_MODE back to test (or the variable gone: docker-compose falls back to test) left the
  // site open, and a test card bought for real. The gate reads the refusals on every request.
  assert.equal(openToPublic(false, []), true)
  assert.equal(openToPublic(false, ['Paiements en mode test.']), false)
  assert.equal(openToPublic(true, []), false)
  assert.equal(openToPublic(null, []), false)
  // A site that did not ask for the checks has no refusal: it opens as before.
  assert.equal(openToPublic(false, unreadyOpening({}, [refusesAlways], env)), true)
})

void test('prices: a site that did not choose a style writes its amounts as Intl did (prices.style)', () => {
  const intl = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' })
  assert.equal(formatMoney(125000, 'fr'), intl.format(1250))
  assert.equal(formatMoney(21400, 'fr'), intl.format(214))
})

void test('opening: the site settings say why an unticked site stays closed', () => {
  // Seen by session 84 (7 December 2026): the gate closed the site again while Stripe was back in
  // test mode, but the box still showed unticked and nothing said why. The banner gives the reasons.
  const refusals = ['Stripe est encore en mode test.']
  assert.deepEqual(closedDespiteUntickedBox(false, refusals), refusals)
  // Ticked, or nothing refused: no banner (the box already tells the truth).
  assert.deepEqual(closedDespiteUntickedBox(true, refusals), [])
  assert.deepEqual(closedDespiteUntickedBox(null, refusals), [])
  assert.deepEqual(closedDespiteUntickedBox(false, []), [])
  // A site that did not ask for the checks never sees it.
  assert.deepEqual(closedDespiteUntickedBox(false, unreadyOpening({}, [refusesAlways], env)), [])
})

void test('admin menu: a site without its own menu keeps every group open, as before', () => {
  assert.deepEqual(DEFAULT_ADMIN_MENU.closed ?? [], [])
})

void test('the core declares the error tracker’s package: starter:update tells a site to add it', () => {
  const manifest = JSON.parse(readFileSync('starter.json', 'utf8')) as {
    pieces: Record<string, { dependencies?: string[] }>
  }
  assert.ok(manifest.pieces['core']?.dependencies?.includes('@sentry/nextjs'))
})

void test('security: a site without a setting fails on HIGH and CRITICAL, like every other site', () => {
  assert.deepEqual(severities(undefined), ['HIGH', 'CRITICAL'])
})
