import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { siteSuiteHooks } from './support/site-suite.mjs'

void test('without a suite of its own, a site adds no stage', async () => {
  const hooks = siteSuiteHooks({})
  await hooks.staticStages({})
  assert.deepEqual(hooks.browser.env({}), {})
  assert.equal(hooks.browser.timeout, 600000)
  assert.deepEqual(hooks.browser.stageJourneys, [])
  await hooks.browser.stages({}, { index: 1, total: 1, files: [] })
})

void test('the hooks of a site are kept as given', () => {
  const webStages = () => Promise.resolve()
  const env = () => ({ SALE_LINK_FILE: '/tmp/x' })
  const hooks = siteSuiteHooks({ webStages, browser: { env, timeout: 600000 } })
  assert.equal(hooks.webStages, webStages)
  assert.equal(hooks.browser.env, env)
  assert.equal(hooks.browser.timeout, 600000)
})

void test('a misspelt or malformed hook stops the suite instead of being skipped', () => {
  for (const [module, reason] of [
    [{ webStage: () => Promise.resolve() }, /export inconnu « webStage »/],
    [{ default: {} }, /export inconnu « default »/],
    [{ databaseStages: ['tests/x.integration.ts'] }, /databaseStages doit être une fonction/],
    [{ browser: { envs: () => ({}) } }, /browser\.envs inconnu/],
    [{ browser: { timeout: '10m' } }, /browser\.timeout/],
    [{ browser: { stages: ['tests/e2e/x.spec.ts'] } }, /browser\.stages doit être une fonction/],
    [{ browser: { stageJourneys: 'x.spec.ts' } }, /browser\.stageJourneys doit être une liste/],
  ] as const)
    assert.throws(() => siteSuiteHooks(module), reason)
})

void test('the suite of this site, if it has one, is well formed', async () => {
  const path = resolve('tests/site-suite.mjs')
  if (!existsSync(path)) return
  siteSuiteHooks((await import(pathToFileURL(path).href)) as Record<string, unknown>)
})
