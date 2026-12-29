import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'
import ts from 'typescript'
import sitemap from '../src/app/sitemap'
import { modules } from '../src/modules'
import { sitePages } from '@slot/sitemap'
import { sourceFiles } from './support/architecture'

// Slots: what a site may draw itself without changing a file of the starter. `@slot/<name>` is the
// site's src/site/slots/<name> when it exists, the core's default src/core/slots/<name> otherwise.
const coreDir = 'src/core/slots'
const siteDir = 'src/site/slots'
const names = (dir: string) =>
  existsSync(dir) ? readdirSync(dir).filter((file) => /\.tsx?$/.test(file)) : []
const stem = (file: string) => file.replace(/\.tsx?$/, '')

void test('tsconfig answers a slot with the site file first, then the core default', () => {
  const config = ts.readConfigFile('tsconfig.json', (path) => ts.sys.readFile(path))
  const paths = (config.config as { compilerOptions: { paths: Record<string, string[]> } })
    .compilerOptions.paths
  assert.deepEqual(paths['@slot/*'], ['./src/site/slots/*', './src/core/slots/*'])
})

void test('every site slot replaces a slot of the core, under the same name', () => {
  const defaults = names(coreDir).map(stem)
  // A misspelt file would never be read: the core's default would answer, silently.
  for (const file of names(siteDir))
    assert.ok(
      defaults.includes(stem(file)),
      `${siteDir}/${file} : aucun emplacement de ce nom (${defaults.join(', ')})`,
    )
})

void test('every slot imported has a default in the core', async () => {
  const defaults = names(coreDir).map(stem)
  const files = [...(await sourceFiles('src')), ...(await sourceFiles('tests'))]
  for (const { path, source } of files)
    for (const [, name] of source.matchAll(/from '@slot\/([^']+)'/g))
      assert.ok(defaults.includes(name ?? ''), `${path} : @slot/${name} sans défaut`)
})

void test('TypeScript resolves each slot to the site file, or else to the core default', () => {
  const { options } = ts.parseJsonConfigFileContent(
    ts.readConfigFile('tsconfig.json', (path) => ts.sys.readFile(path)).config,
    ts.sys,
    process.cwd(),
  )
  for (const file of names(coreDir)) {
    const site = names(siteDir).find((own) => stem(own) === stem(file))
    const expected = resolve(site ? `${siteDir}/${site}` : `${coreDir}/${file}`)
    const found = ts.resolveModuleName(
      `@slot/${stem(file)}`,
      resolve('src/app/x.ts'),
      options,
      ts.sys,
    )
    assert.equal(found.resolvedModule?.resolvedFileName, expected, stem(file))
  }
})

void test('the layout draws the maintenance page of the slot', () => {
  const layout = readFileSync('src/app/(frontend)/[locale]/layout.tsx', 'utf8')
  assert.match(layout, /import \{ MaintenancePage \} from '@slot\/MaintenancePage'/)
})

void test('the sitemap lists the site pages of the slot, then the legal pages', () => {
  const before = { ...process.env }
  process.env['PUBLIC_INDEXING'] = 'true'
  process.env['APP_URL'] = 'https://example.test'
  try {
    const urls = sitemap().map((entry) => entry.url)
    const own = sitePages.flatMap((paths) => [paths.fr, paths.en])
    assert.ok(own.length > 0)
    assert.deepEqual(
      urls.slice(0, own.length),
      own.map((path) => `https://example.test${path}`),
    )
    assert.ok(urls.includes('https://example.test/fr/mentions-legales'))
    process.env['PUBLIC_INDEXING'] = 'false'
    assert.deepEqual(sitemap(), [])
  } finally {
    process.env = before
  }
})

void test('the sitemap lists the order page only for a site with the orders module (publicPages)', () => {
  const before = { ...process.env }
  process.env['PUBLIC_INDEXING'] = 'true'
  process.env['APP_URL'] = 'https://example.test'
  try {
    const urls = sitemap().map((entry) => entry.url)
    const withOrders = modules.some((entry) => entry.name === 'orders')
    assert.equal(urls.includes('https://example.test/fr/commande'), withOrders)
    assert.equal(urls.includes('https://example.test/en/commande'), withOrders)
  } finally {
    process.env = before
  }
})

void test('point 8: the 404 and the error page draw their content in the frames of their slots', () => {
  const notFound = readFileSync('src/app/(frontend)/[locale]/not-found.tsx', 'utf8')
  assert.match(notFound, /import \{ NotFoundFrame \} from '@slot\/NotFoundFrame'/)
  assert.match(notFound, /<NotFoundFrame\s+locale=\{locale\}/)
  const error = readFileSync('src/app/(frontend)/[locale]/error.tsx', 'utf8')
  assert.match(error, /import \{ ErrorFrame \} from '@slot\/ErrorFrame'/)
  assert.match(error, /<ErrorFrame\s+locale=\{language\}/)
})
