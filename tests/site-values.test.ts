import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { repositoryFiles } from '../scripts/repository-files.mjs'
import { isAllowed, siteValueOffenders, wordOffenders } from '../scripts/site-values.mjs'
import { site } from '../src/core/site'

// Values come from the configuration, so the same test protects any site made from this one. The
// matching and the allow-list live in scripts/site-values.mjs, shared with scripts/init-site.mjs.

/** Every file of the repository is scanned, except the allow-list of scripts/site-values.mjs. */
export const scanned: RegExp[] = [/./]

const files = repositoryFiles()

void test('no per-site value is written outside the site configuration', () => {
  const entries = files
    .filter((path) => scanned.some((pattern) => pattern.test(path)) && !isAllowed(path))
    .map((path): [string, string] => [path, readFileSync(path, 'utf8')])
  const offenders = siteValueOffenders(site, entries).map(
    ({ path, line, value }) => `${path}:${line} (${value})`,
  )
  assert.deepEqual(offenders, [])
})

/**
 * The sites made from this starter. Their names stay in their own repositories: a comment or a
 * value of the starter that names one would land in every other site. Listed here, in an allowed
 * fixture file, so a site that runs this test does not find its own name in a shared script.
 * The first site, the one the starter came from, is guarded by tests/no-manon-data.test.ts.
 */
export const starterSites = [
  'Telasora',
  'plateforme-art',
  'deckdock',
  'deckdock-hub',
  'eau-robinet',
  'engrami',
]

void test('the starter never names a site made from it', (t) => {
  // In a site, its own name is everywhere and its check above already covers it.
  if (!site.identity.domain.endsWith('.invalid')) {
    t.skip('initialised site')
    return
  }
  const entries = files
    .filter((path) => !isAllowed(path))
    .map((path): [string, string] => [path, readFileSync(path, 'utf8')])
  const offenders = wordOffenders(starterSites, entries).map(
    ({ path, line, value }) => `${path}:${line} (${value})`,
  )
  assert.deepEqual(offenders, [])
})

void test('a tools report may name the site it measures, and nothing else beside it', () => {
  // Release of 10 December 2026: the report's .json held the development base's name.
  assert.ok(isAllowed('docs/audits/outils/2026-12-10.json'))
  assert.ok(isAllowed('docs/audits/outils/2026-12-10.md'))
  assert.equal(isAllowed('docs/audits/autre.json'), false)
  assert.equal(isAllowed('docs/audits/outils/lire.mjs'), false)
})

void test('the starter’s new-project workflow may name its throwaway project, no other workflow', () => {
  // Série 57 (29 December 2026): init-site refused the CI's own project (« jetable »), whose
  // values its workflow writes; every new-project job failed before writing anything.
  assert.ok(isAllowed('.github/workflows/nouveau-projet.yml'))
  assert.equal(isAllowed('.github/workflows/ci.yml'), false)
})

void test('per-site values are matched as whole words, case-insensitively', () => {
  const config = {
    ...site,
    slug: 'essai-bleu',
    identity: { ...site.identity, displayName: 'Atelier Essai', domain: 'essai.fr' },
    app: { ...site.app, port: 3400 },
    deploy: { ...site.deploy, directory: '/srv/essai-bleu', defaultHost: 'essai.fr' },
  }
  const found = (line: string) =>
    siteValueOffenders(config, [['a.ts', line]]).map((hit) => hit.value)
  // Generic words that merely contain a value: « nécessaire », « réessayer », a longer number.
  assert.deepEqual(found('Paiement nécessaire ; réessayer ; 34000 ; atelier essaim'), [])
  assert.deepEqual(found("const name = 'essai'"), ['essai'])
  assert.deepEqual(found('ESSAI-BLEU_prod'), ['essai-bleu', 'essai'])
  assert.deepEqual(found('Bienvenue chez Atelier essai'), ['essai', 'Atelier Essai'])
  assert.deepEqual(found('https://www.essai.fr/x'), ['essai', 'essai.fr'])
  assert.deepEqual(found('port: 3400,'), ['3400'])
  const measured = {
    ...config,
    analytics: {
      host: 'https://stats.essai.test',
      websiteId: '3f1c2a4e-8b7d-4c6e-9a5f-1e2d3c4b5a69',
    },
  }
  assert.deepEqual(
    siteValueOffenders(measured, [['a.ts', "id: '3f1c2a4e-8b7d-4c6e-9a5f-1e2d3c4b5a69'"]]).map(
      (hit) => hit.value,
    ),
    ['3f1c2a4e-8b7d-4c6e-9a5f-1e2d3c4b5a69'],
  )
})

void test('client components never import the site configuration', () => {
  const clientImporters = files.filter(
    (path) =>
      /^src\/.*\.tsx$/.test(path) &&
      /^['"]use client['"]/.test(readFileSync(path, 'utf8')) &&
      /from ['"][^'"]*core\/site['"]/.test(readFileSync(path, 'utf8')),
  )
  assert.deepEqual(clientImporters, [])
})
