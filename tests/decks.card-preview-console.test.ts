// The browser journeys' error filter (tests/support/card-preview-console.ts, isCardScriptRefusal, the
// `ignore` of pageErrors) leaves out a card preview's refusal of its card's own script, and only that: the deck fixtures' template holds a
// script (tests/support/catalogue-seed.ts, CARD_SCRIPT_MARKER) that the preview's policy blocks by
// design, so a journey through a deck page saw it as the page's error (suggest-fix.spec.ts).
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { PREVIEW_SCRIPT_HASH } from '../src/site/headers.mjs'
import { PREVIEW_HEIGHT_SCRIPT } from '../src/modules/decks/application/preview-height'
import { fromCardPreview, isCardScriptRefusal } from './support/card-preview-console'
import { catalogueDeck } from './support/catalogue-seed'

const page = 'http://127.0.0.1:59080/fr/d/ada-corrige/capitales?edition=fr'
const preview =
  'http://127.0.0.1:59080/preview/ada-corrige/capitales/fr/note/capitales%2Ffr-1/front'
const sha256 = (script: string) => createHash('sha256').update(script, 'utf8').digest('base64')

/** Chromium's message for an inline script the preview's policy refuses. */
const refusal = (hash: string) =>
  `Executing inline script violates the following Content Security Policy directive 'script-src '${PREVIEW_SCRIPT_HASH}''. Either the 'unsafe-inline' keyword, a hash ('sha256-${hash}'), or a nonce ('nonce-...') is required to enable inline execution. The action has been blocked.`

/** The inline script of the fixtures' card template, as the preview document carries it. */
const cardScript = (): string => {
  const front = catalogueDeck({ id: 'x', edition: 'fr', version: 'v1' }).notetypes[0]?.templates[0]
    ?.front
  const script = /<script>([\s\S]*?)<\/script>/.exec(front ?? '')?.[1]
  if (!script?.includes('CARD_SCRIPT_MARKER')) throw new Error('the fixture lost its card script')
  return script
}

void test('the hub’s height script is the one the preview policy pins', () => {
  assert.equal(`sha256-${sha256(PREVIEW_HEIGHT_SCRIPT)}`, PREVIEW_SCRIPT_HASH)
})

void test('the refusal seen in suggest-fix.spec.ts is the fixtures’ card script, not the height script', () => {
  assert.equal(sha256(cardScript()), 'eAh35/Hy5bG1g0RYb3Yd/VaKEOSebsvI+1IBTfFC0qI=')
  assert.notEqual(`sha256-${sha256(cardScript())}`, PREVIEW_SCRIPT_HASH)
})

void test('a preview refusing its card’s script is not the page’s error', () => {
  const entry = { type: 'error', text: refusal(sha256(cardScript())), url: preview }
  assert.equal(fromCardPreview(entry, page), true)
  assert.equal(isCardScriptRefusal(entry, page), true)
  // A relative location resolves against the page.
  assert.equal(isCardScriptRefusal({ ...entry, url: '/preview/a/b/fr/0/front' }, page), true)
})

void test('every other error stays the page’s', () => {
  const text = refusal(sha256(cardScript()))
  // The same refusal on the site's own page (no preview behind it).
  assert.equal(isCardScriptRefusal({ type: 'error', text, url: page }, page), false)
  assert.equal(isCardScriptRefusal({ type: 'error', text, url: '' }, page), false)
  // Another error of the preview (its height script failing, for one).
  assert.equal(
    isCardScriptRefusal({ type: 'error', text: 'TypeError: x is undefined', url: preview }, page),
    false,
  )
  // Another directive of the preview's policy (an image from elsewhere).
  assert.equal(
    isCardScriptRefusal(
      {
        type: 'error',
        text: "Refused to load the image 'https://elsewhere.test/map.png' because it violates the following Content Security Policy directive: \"img-src 'self'\".",
        url: preview,
      },
      page,
    ),
    false,
  )
  // A site page's own policy refusing a script.
  assert.equal(
    isCardScriptRefusal(
      {
        type: 'error',
        text: "Executing inline script violates the following Content Security Policy directive 'script-src 'self' 'nonce-abc''.",
        url: preview,
      },
      page,
    ),
    false,
  )
})
