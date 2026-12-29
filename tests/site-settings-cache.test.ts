import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Payload } from 'payload'
import type * as cache from '../src/core/http/site-settings-cache'
import {
  SITE_SETTINGS_TTL_MS,
  forgetSiteSettings,
  siteSettingsOf,
} from '../src/core/http/site-settings-cache'

const counting = (answer: () => Promise<unknown>) => {
  let reads = 0
  const payload = {
    findGlobal: () => {
      reads += 1
      return answer()
    },
  } as unknown as Payload
  return { payload, reads: () => reads }
}

void test('the site settings are read once every few seconds, and at once after a save', async () => {
  forgetSiteSettings()
  const { payload, reads } = counting(() => Promise.resolve({ maintenance: true }))
  await siteSettingsOf(payload, 1000)
  await siteSettingsOf(payload, 1000 + SITE_SETTINGS_TTL_MS - 1)
  assert.equal(reads(), 1)
  await siteSettingsOf(payload, 1000 + SITE_SETTINGS_TTL_MS)
  assert.equal(reads(), 2)
  forgetSiteSettings()
  await siteSettingsOf(payload, 1000 + SITE_SETTINGS_TTL_MS + 1)
  assert.equal(reads(), 3)
})

void test('a failed reading is never kept', async () => {
  forgetSiteSettings()
  let fail = true
  const { payload, reads } = counting(() =>
    fail ? Promise.reject(new Error('base absente')) : Promise.resolve({ maintenance: false }),
  )
  await assert.rejects(siteSettingsOf(payload, 1))
  fail = false
  assert.deepEqual(await siteSettingsOf(payload, 2), { maintenance: false })
  assert.equal(reads(), 2)
})

void test('a save forgets the reading in every copy of the module (pages and API routes)', async () => {
  // Next.js loads this module once per bundle: the administration's save (an API route) forgot
  // its own copy while the pages kept serving the old settings (maintenance, « Comptes de test »).
  const copy = (await import(
    `../src/core/http/site-settings-cache.ts?copie=${String(Date.now())}`
  )) as typeof cache
  forgetSiteSettings()
  const { payload, reads } = counting(() => Promise.resolve({ maintenance: true }))
  await siteSettingsOf(payload, 1000)
  copy.forgetSiteSettings()
  await siteSettingsOf(payload, 1001)
  assert.equal(reads(), 2)
  // And one reading serves both copies.
  await copy.siteSettingsOf(payload, 1002)
  assert.equal(reads(), 2)
})
