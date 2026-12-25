import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'

// With the pseudo-language on before any text is loaded, as a site's server starts for its
// pseudo-language journey: every text of the core and of the kit's modules still present must come
// out in it. A text object not given to textes() (src/core/i18n/textes.ts) stays plain, and fails
// here. A site's own modules and src/site are its own: it may check them the same way.
process.env.NEXT_PUBLIC_PSEUDO_LANGUE = '1'

const files = [
  'src/core/i18n/messages.ts',
  'src/core/i18n/legal.ts',
  ...['accounts', 'addresses', 'orders'].map((module) => `src/modules/${module}/messages.ts`),
].filter((file) => existsSync(file))

/** Every string of a tree of texts with its path; text functions are given a sample value. */
function strings(value: unknown, path: string): { path: string; text: string }[] {
  if (typeof value === 'string') return [{ path, text: value }]
  if (typeof value === 'function') {
    const fn = value as (...args: unknown[]) => unknown
    return strings(fn(...Array.from({ length: fn.length }, () => 3)), `${path}()`)
  }
  if (typeof value !== 'object' || value === null) return []
  return Object.entries(value).flatMap(([key, item]) =>
    key === 'value' ? [] : strings(item, `${path}.${key}`),
  )
}

/** Exports that hold codes in each language, not texts: addresses (`legalSlugs`), paths, keys. */
const CODES = /(Slugs|Paths|Keys)$/

const isTexts = (value: unknown): value is { fr: unknown; en: unknown } =>
  typeof value === 'object' && value !== null && 'fr' in value && 'en' in value

void test('on, every text of the core and of the kit’s modules is in the pseudo-language', async () => {
  const { hasPlainLetters } = await import('../packages/i18n/src/pseudo.ts')
  const plain: string[] = []
  for (const file of files) {
    const exports = (await import(pathToFileURL(file).href)) as Record<string, unknown>
    for (const [name, value] of Object.entries(exports))
      if (isTexts(value) && !CODES.test(name))
        for (const { path, text } of strings(value, `${file} ${name}`))
          if (hasPlainLetters(text)) plain.push(`${path} : ${text}`)
  }
  assert.deepEqual(plain, [], 'Textes hors de textes() (src/core/i18n/textes.ts)')
})
