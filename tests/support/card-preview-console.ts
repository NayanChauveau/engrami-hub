// Which browser console messages come from a card preview rather than from the site's page: the
// `ignore` of pageErrors (tests/e2e/site-support.ts) in tests/e2e/suggest-fix.spec.ts. A preview
// (/preview/…, src/modules/decks/adapters/http/preview-route.ts) is its own document in a
// sandboxed iframe; Playwright reports its console on the parent page.
// Type-only import: tests/decks.card-preview-console.test.ts runs it under node:test.
import type { ConsoleEntry } from '../e2e/site-support'
import { PREVIEW_SCRIPT_HASH } from '../../src/site/headers.mjs'

/** Whether the message was logged by a card preview's document (resolved against the page's URL). */
export const fromCardPreview = (entry: Pick<ConsoleEntry, 'url'>, pageUrl: string): boolean =>
  new URL(entry.url || 'about:blank', pageUrl).pathname.startsWith('/preview/')

/**
 * Whether the message is a preview's policy refusing the card's own inline script, as designed
 * (PREVIEW_POLICY of src/site/headers.mjs runs only the hub's height script). Only that refusal:
 * any other error of a preview, the height script's included, is still the page's error.
 */
export const isCardScriptRefusal = (entry: ConsoleEntry, pageUrl: string): boolean =>
  entry.type === 'error' &&
  fromCardPreview(entry, pageUrl) &&
  entry.text.includes(`'script-src '${PREVIEW_SCRIPT_HASH}''`)
