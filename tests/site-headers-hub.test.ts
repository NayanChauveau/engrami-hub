// Engrami hub: the protections of the paths where it serves what authors wrote, as next.config.mjs
// sends them once the kit's rules and the site's (src/site/headers.mjs) are put together. Next.js
// keeps the last configured header of a key, and a configured header over the route's own.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getPathMatch } from 'next/dist/shared/lib/router/utils/path-match.js'
import config from '../next.config.mjs'
import {
  BADGE_POLICY,
  DECK_FILES_POLICY,
  PREVIEW_POLICY,
  PREVIEW_SCRIPT_HASH,
} from '../src/site/headers.mjs'

interface Rule {
  source: string
  headers: { key: string; value: string }[]
}

/** The value Next.js sends for `key` on `path`: the last configured rule that sets it. */
async function header(path: string, key: string): Promise<string | undefined> {
  const rules = await (config as { headers: () => Promise<Rule[]> }).headers()
  let value: string | undefined
  for (const rule of rules)
    if (getPathMatch(rule.source)(path) !== false)
      for (const entry of rule.headers)
        if (entry.key.toLowerCase() === key.toLowerCase()) value = entry.value
  return value
}

const directives = (policy: string) =>
  new Map(
    policy
      .split(';')
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const [name = '', ...values] = part.split(/\s+/)
        return [name, values.join(' ')] as const
      }),
  )

void test('a deck file never runs, loads nor is framed: sandbox, nothing allowed', async () => {
  for (const path of ['/d/lea/deck-1/en/media/a.svg', '/d/lea/deck-1/en/index.json'])
    assert.equal(await header(path, 'Content-Security-Policy'), DECK_FILES_POLICY, path)
  assert.equal(DECK_FILES_POLICY, "default-src 'none'; frame-ancestors 'none'; sandbox")
})

void test('a deck badge, opened on its own, runs, loads and is framed no more than a deck file', async () => {
  assert.equal(await header('/badge/lea/deck-1.svg', 'Content-Security-Policy'), BADGE_POLICY)
  assert.equal(BADGE_POLICY, DECK_FILES_POLICY)
})

void test('a card preview keeps its sandbox, as before: the header and the document together', async () => {
  const path = '/preview/lea/deck-1/en/12/front'
  const sent = await header(path, 'Content-Security-Policy')
  assert.equal(sent, PREVIEW_POLICY)
  const policy = directives(PREVIEW_POLICY)
  // Scripts only in a sandbox without allow-same-origin: an opaque origin.
  assert.equal(policy.get('sandbox'), 'allow-scripts')
  assert.ok(!PREVIEW_POLICY.includes('allow-same-origin'))
  // The route's own policy, directive for directive; the media path of the edition, which a
  // static header cannot name, is kept by the document's own policy (previewMetaCSP), enforced
  // with the header: together they allow exactly what the route's policy allowed.
  // The route's own policy (previewCSP of the decks module, written out here: a test outside the
  // module never imports it) and the document's (previewMetaCSP), for an edition's media path.
  const mediaBase = 'https://engrami.test/d/lea/deck-1/en/media/'
  const route = directives(
    `default-src 'none'; script-src '${PREVIEW_SCRIPT_HASH}'; img-src ${mediaBase}; media-src ${mediaBase}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; sandbox allow-scripts; frame-ancestors 'self'`,
  )
  const meta = directives(
    `default-src 'none'; script-src '${PREVIEW_SCRIPT_HASH}'; img-src ${mediaBase}; media-src ${mediaBase}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'`,
  )
  assert.deepEqual([...policy.keys()].sort(), [...route.keys()].sort())
  for (const [name, value] of route)
    if (name === 'img-src' || name === 'media-src') {
      assert.equal(policy.get(name), "'self'", name)
      assert.equal(meta.get(name), mediaBase, name)
    } else assert.equal(policy.get(name), value, name)
  // One script, the hub's, by its hash: never 'unsafe-inline', a host or the card's own scripts.
  assert.equal(policy.get('script-src'), `'${PREVIEW_SCRIPT_HASH}'`)
  assert.match(PREVIEW_SCRIPT_HASH, /^sha256-[A-Za-z0-9+/]{43}=$/)
  for (const name of ['connect-src', 'frame-src', 'font-src', 'object-src'])
    assert.ok(!policy.has(name), name)
})

void test('every other path keeps the kit baseline', async () => {
  for (const path of [
    '/fr',
    '/fr/decks/lea/deck-1',
    '/dx/a',
    '/previews',
    '/preview',
    '/fr/preview/x',
    '/badge',
    '/badges/a',
  ])
    assert.equal(
      await header(path, 'Content-Security-Policy'),
      "frame-ancestors 'self'; base-uri 'self'; object-src 'none'",
      path,
    )
})
