// The ratchet against hand-written values (scripts/design-system/hand-values.mjs): what it counts,
// where it looks (the site's settings), and that it only goes down.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import {
  compare,
  handValues,
  measure,
  scannedFiles,
} from '../scripts/design-system/hand-values.mjs'
import { settingsOf } from '../scripts/design-system/reglages.mjs'

/** The settings with their defaults, for a site that has some. */
const settled = (raw: Parameters<typeof settingsOf>[0]) => {
  const settings = settingsOf(raw)
  assert.ok(settings)
  return settings
}

void test('CSS: a size in px, rem or em is counted; a token, zero or a comment is not', () => {
  const css = `.a { font-size: 13px; padding: 0 var(--space-4); gap: 6px; }
    .b { margin: 0; line-height: var(--type-body-line); /* padding: 14px */ }
    .c { min-height: calc(var(--target) + 2px); width: 12px; }`
  assert.equal(handValues('x.css', css), 4)
})

void test('CSS: rules, radii, outlines and widths since the review of 8 December 2026 (tâche F)', () => {
  const css = `.a { border-top: 1px solid var(--line); border-bottom-width: 2px; border-radius: 999px; }
    .b { outline: 2px solid var(--ring); outline-offset: 3px; text-underline-offset: 4px; max-width: 30rem; }
    .c { border-top: var(--border-hairline) solid var(--line); border-radius: var(--radius-round); }
    .d { outline: var(--focus-ring-width) solid var(--ink); outline-offset: var(--focus-ring-offset); border: 0; }`
  assert.equal(handValues('x.css', css), 7)
})

void test('CSS: a value right under a comment that says why it is off the scales is not counted', () => {
  const css = `.a {
    /* ds.css: 14 px, off the spacing scale (reported). */
    padding: 14px var(--space-4);
    gap: 6px;
  }`
  assert.equal(handValues('x.css', css), 1)
})

void test('TSX: Tailwind arbitrary sizes and figures in inline styles are counted', () => {
  const tsx = `<p className="h-[44px] text-[13px] mt-[var(--space-2)] w-1/2" style={{ fontSize: 15, margin: 0, width: 342, borderRadius: 999 }} />`
  assert.equal(handValues('x.tsx', tsx), 5)
})

void test('the screens are scanned, not the stories, nor the generated tokens, nor a domain', () => {
  const root = mkdtempSync(join(tmpdir(), 'hand-values-'))
  try {
    const write = (path: string, text = '') => {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), text)
    }
    write('src/styles/page.css', '.a { gap: 6px; padding: 4px }')
    write('src/styles/tokens.css', '.t { gap: 6px }')
    write('src/site/Home.tsx', '<p className="h-[44px]" />')
    write('src/site/Home.stories.tsx', '<p className="h-[44px]" />')
    write('src/modules/shop/ui/Cart.tsx', '<p style={{ width: 342 }} />')
    // A view moved to the module's site folder (K6b) stays counted.
    write('src/modules/shop/site/CartPage.tsx', '<p className="text-[0.9rem]" />')
    write('src/modules/shop/domain/rules.tsx', '<p style={{ width: 342 }} />')
    const { handValues: settings } = settled({
      components: { site: 'src/site/ui' },
      classes: { prefix: 'vs-', stylesheet: 'src/styles/ds.css' },
      handValues: { skippedStyles: ['src/styles/tokens.css'] },
    })
    assert.deepEqual(scannedFiles(root, settings), [
      'src/modules/shop/site/CartPage.tsx',
      'src/modules/shop/ui/Cart.tsx',
      'src/site/Home.tsx',
      'src/styles/page.css',
    ])
    assert.deepEqual(measure(root, settings), {
      'src/modules/shop/site/CartPage.tsx': 1,
      'src/modules/shop/ui/Cart.tsx': 1,
      'src/site/Home.tsx': 1,
      'src/styles/page.css': 2,
    })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

void test('the ratchet: above the baseline fails, below it asks to lower it', () => {
  const { above, below } = compare({ 'a.css': 3, 'b.css': 2 }, { 'a.css': 4, 'c.tsx': 1 })
  assert.deepEqual(above, ['a.css : 4 (référence 3)', 'c.tsx : 1 (référence 0)'])
  assert.deepEqual(below, ['b.css'])
})
