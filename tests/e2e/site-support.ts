import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'

// Engrami's journeys: the kit's helpers (./support), with what the hub's pages need on top. The
// kit's own journeys keep ./support as it is.
export { admin, enrolTotp, lateFormState, signInAdmin, typeTotpCode } from './support'

/** Content Security Policy violations seen by the browser in the current test (src/core/http/csp.ts). */
const cspViolations = new WeakMap<Page, string[]>()

function watchCsp(page: Page) {
  const seen: string[] = []
  cspViolations.set(page, seen)
  page.on('console', (message) => {
    // A card preview's own policy refuses the author's scripts by design (decks module,
    // preview-route.ts): its document runs in a sandbox, not in the site's pages.
    if (
      new URL(message.location().url || 'about:blank', page.url()).pathname.startsWith('/preview/')
    )
      return
    if (message.type() === 'error' && /Content Security Policy/i.test(message.text()))
      seen.push(`${page.url()}: ${message.text()}`)
  })
  page.on('request', (request) => {
    if (request.url().endsWith('/api/csp-report'))
      seen.push(`${page.url()}: report ${request.postData()}`)
  })
}

/**
 * The kit's hooks of every spec file (./support, guardEveryPage): no public provider reached, no
 * CSP violation on any page; a card preview's refusals of its own scripts are not the page's.
 */
export function guardEveryPage() {
  test.beforeEach(async ({ page, context }) => {
    await page.route('**/api/addresses', (route) => route.fulfill({ json: { suggestions: [] } }))
    watchCsp(page)
    context.on('page', watchCsp)
  })

  test.afterEach(async ({ context }) => {
    const all = context.pages().flatMap((page) => cspViolations.get(page) ?? [])
    expect(all, 'Violations de la Content Security Policy').toEqual([])
  })
}

/**
 * The kit's accessibility check (./support), once the page shows its final colours: after a theme
 * switch (emulateMedia) the page follows on the client (ThemeSync, once hydrated), then its colours
 * animate for a moment, and axe would measure a false contrast failure on slower CI runners.
 */
export async function accessibilityViolations(page: Page) {
  await page.waitForFunction(() => {
    // The administration keeps Payload's own theme: nothing to wait for there.
    if (window.location.pathname.startsWith('/admin')) return true
    let stored: string | null = null
    try {
      stored = window.localStorage.getItem('site-theme')
    } catch {
      stored = null
    }
    const dark =
      stored === 'dark' ||
      (stored !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches)
    return document.documentElement.classList.contains('dark') === dark
  })
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  )
  await page.waitForFunction(() => document.getAnimations().length === 0)
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  return violations.map(
    (violation) =>
      `${violation.impact ?? 'unknown'} ${violation.id}: ${violation.nodes
        .map((node) => node.target.join(' '))
        .slice(0, 3)
        .join(' | ')}`,
  )
}

/**
 * The page's script errors and console errors from now on (a hydration mismatch is one): the array
 * fills as the page runs. A 404 page's own response is not an error of the page.
 */
export function pageErrors(page: Page, options: PageErrorsOptions = {}): string[] {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(`${page.url()}: ${error.message}`))
  page.on('console', (message) => {
    const entry = { type: message.type(), text: message.text(), url: message.location().url }
    if (options.ignore?.(entry, page.url())) return
    if (entry.type === 'error' && !entry.text.includes('status of 404'))
      errors.push(`${page.url()}: ${entry.text}`)
  })
  return errors
}

/** A console message, as Playwright gives it: its type, its text and the document that logged it. */
export interface ConsoleEntry {
  type: string
  text: string
  /** `message.location().url`: the address of the document that logged it (an iframe's own), or empty. */
  url: string
}

export interface PageErrorsOptions {
  /**
   * A console message that is not an error of the page, for a journey that expects one precise
   * message (a card preview's policy refusing the card's own script). Keep it as narrow as the
   * expected message: anything else is still collected. Script errors (`pageerror`) are never ignored.
   */
  ignore?: (entry: ConsoleEntry, pageUrl: string) => boolean
}

/** Horizontal overflow of the page, in pixels (0 or less: nothing sticks out). */
export const pageOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
