// A site's own 308 redirects (site.config.json `redirects`), checked by src/core/http/site-redirects.mjs.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { siteRedirects } from '../src/core/http/site-redirects.mjs'
import { parseSite } from '../src/core/site'

void test('an old address of the site goes to its new one, permanently (308)', () => {
  assert.deepEqual(
    siteRedirects([
      { from: '/fr/conditions-d-utilisation', to: '/fr/conditions-generales-d-utilisation' },
    ]),
    [
      {
        source: '/fr/conditions-d-utilisation',
        destination: '/fr/conditions-generales-d-utilisation',
        permanent: true,
      },
    ],
  )
  assert.deepEqual(siteRedirects(), [])
})

void test('never another domain, nor a loop, nor something that is not a path', () => {
  for (const to of ['https://ailleurs.example', '//ailleurs.example', '/\\\\ailleurs', 'x'])
    assert.throws(() => siteRedirects([{ from: '/a', to }]), JSON.stringify(to))
  assert.throws(() => siteRedirects([{ from: '/a', to: '/a' }]), /elle-même/)
  assert.throws(() => siteRedirects({}), /une liste/)
})

void test('site.config.json takes the redirects and refuses a broken one', () => {
  const raw = JSON.parse(readFileSync('site.config.json', 'utf8')) as Record<string, unknown>
  const redirects = [{ from: '/fr/ancienne', to: '/fr/nouvelle' }]
  assert.deepEqual(parseSite({ ...raw, redirects }).redirects, redirects)
  assert.throws(() => parseSite({ ...raw, redirects: [{ from: '/a', to: 'https://x.example' }] }))
})
