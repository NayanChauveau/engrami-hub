// Point 2 of the sites going up to prochaine: a site's own HTTP headers (src/site/headers.mjs),
// read and checked by the kit (src/core/http/site-headers.mjs) before next.config.mjs adds them.
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { checkedSiteHeaders, readSiteHeaders } from '../src/core/http/site-headers.mjs'

const sandbox = {
  source: '/d/:path*',
  headers: [{ key: 'Content-Security-Policy', value: "sandbox; default-src 'none'" }],
}

void test('a site’s rules are kept as they are, after the kit’s', () => {
  assert.deepEqual(checkedSiteHeaders([sandbox]), [sandbox])
  assert.deepEqual(checkedSiteHeaders([]), [])
})

void test('a rule that is not one is refused, by its place in the list', () => {
  assert.throws(() => checkedSiteHeaders({}), /src\/site\/headers\.mjs : une liste/)
  assert.throws(() => checkedSiteHeaders([{ source: 'd/x', headers: [] }]), /règle 1 : source/)
  assert.throws(
    () => checkedSiteHeaders([{ source: '/d', headers: [{ key: 'X', value: 1 }] }]),
    /règle 1 : en-tête 1/,
  )
})

void test('a rule may not replace the security baseline on every page', () => {
  for (const key of ['Content-Security-Policy', 'X-Frame-Options', 'Strict-Transport-Security'])
    assert.throws(
      () => checkedSiteHeaders([{ source: '/:path*', headers: [{ key, value: 'x' }] }]),
      /remplacerait la base de sécurité du kit/,
    )
  // Elsewhere than everywhere, it is the site's choice (a sandbox for its served files).
  assert.doesNotThrow(() => checkedSiteHeaders([sandbox]))
})

void test('without the file, no rule; with it, its rules', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'site-headers-'))
  assert.deepEqual(await readSiteHeaders(pathToFileURL(join(dir, 'absent.mjs'))), [])
  const file = join(dir, 'headers.mjs')
  writeFileSync(file, `export const siteHeaders = ${JSON.stringify([sandbox])}\n`)
  assert.deepEqual(await readSiteHeaders(pathToFileURL(file)), [sandbox])
})
