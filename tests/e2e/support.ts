import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { recallAdmin, rememberAdmin } from '../support/browser-admin'
import { totpCode } from '../support/totp'

/** Content Security Policy violations seen by the browser in the current test (src/core/http/csp.ts). */
const cspViolations = new WeakMap<Page, string[]>()

function watchCsp(page: Page) {
  const seen: string[] = []
  cspViolations.set(page, seen)
  page.on('console', (message) => {
    if (message.type() === 'error' && /Content Security Policy/i.test(message.text()))
      seen.push(`${page.url()}: ${message.text()}`)
  })
  page.on('request', (request) => {
    if (request.url().endsWith('/api/csp-report'))
      seen.push(`${page.url()}: report ${request.postData()}`)
  })
}

/** Hooks every spec file installs: no public provider reached, no CSP violation on any page. */
export function guardEveryPage() {
  // Address suggestions call public providers; the browser suite never reaches them.
  test.beforeEach(async ({ page, context }) => {
    await page.route('**/api/addresses', (route) => route.fulfill({ json: { suggestions: [] } }))
    // Every page of every test, other tabs included, must run under the CSP without a violation.
    watchCsp(page)
    context.on('page', watchCsp)
  })

  test.afterEach(async ({ context }) => {
    const all = context.pages().flatMap((page) => cspViolations.get(page) ?? [])
    expect(all, 'Violations de la Content Security Policy').toEqual([])
  })
}

/**
 * Browser administrator, created by the first test that needs it and reused by the others, those
 * of a worker Playwright restarts after a failure included (tests/support/browser-admin.ts).
 */
export const admin = {
  email: 'browser-admin@example.test',
  password: randomBytes(24).toString('hex'),
  secret: '',
}

/** Typed into the six boxes of the payload-totp form, which submits itself once filled. */
export async function typeTotpCode(page: Page, secret: string) {
  await page.waitForLoadState('networkidle')
  await page.locator('form input[type="text"][maxlength="1"]').first().click()
  await page.keyboard.type(totpCode(secret))
}

/**
 * Types the code into the form of `endpoint` (verify-totp or setup-totp) and ends as soon as the
 * page has left the form and /admin/login for the page they open (committed, never loaded), which it
 * does only for an accepted code (payload-totp: a refused code
 * empties the form, which stays): the session then carries the second factor. It never waits for
 * the page the form opens, which no caller needs (each goes on to a page or a request of its own):
 * after an accepted code, that page (the dashboard, through /admin/login) took more than 20 s to
 * load on a loaded machine, and failed the sign-in (a site's journey of its administration, 26
 * December 2026); in the Linux rehearsal, rendering it got the development server killed for lack
 * of memory.
 */
async function typeAcceptedCode(
  page: Page,
  secret: string,
  endpoint: 'verify-totp' | 'setup-totp',
) {
  // The form leaves the moment its answer comes back: an instant, not a page load.
  const leaving = page
    .waitForRequest(
      (request) =>
        request.isNavigationRequest() &&
        request.frame() === page.mainFrame() &&
        !new URL(request.url()).pathname.endsWith(`/${endpoint}`),
      { timeout: 20_000 },
    )
    .catch(
      (error: unknown) =>
        new Error(`Code TOTP refusé par /api/${endpoint} : la page est restée sur le formulaire`, {
          cause: error,
        }),
    )
  await typeTotpCode(page, secret)
  const left = await leaving
  if (left instanceof Error) throw left
  // Accepted: the session came with the answer. The form goes back to the page it was opened from;
  // from /admin/login, that page's own script goes on to /admin once loaded, a second navigation
  // that cut the caller's next page short (« goto is interrupted by another navigation to /admin »
  // on the production build, série 62). Going straight to where that chain ends replaces it, and
  // waits for the answer only, never for the page to load (on a loaded machine, the dashboard
  // takes 20 s and more: the site's own journeys hold it longer still).
  const back = new URL(left.url())
  await page.goto(/\/admin\/login\/?$/.test(back.pathname) ? '/admin' : back.href, {
    waitUntil: 'commit',
  })
}

/** First sign-in: the setup view shows the key, as an authenticator app or password manager reads it. */
export async function enrolTotp(page: Page): Promise<string> {
  await expect(page).toHaveURL(/\/admin\/setup-totp/)
  await expect(page.getByText('gestionnaire de mots de passe')).toBeVisible()
  await page.waitForLoadState('networkidle')
  await page.getByRole('button', { name: 'Ajouter le code manuellement' }).click()
  const secret = (await page.locator('code').first().innerText()).replace(/\s/g, '')
  expect(secret).toMatch(/^[A-Z2-7]{32,}$/)
  await typeAcceptedCode(page, secret, 'setup-totp')
  return secret
}

/**
 * Signs the administrator in, with the second factor: the first call creates the first account
 * and enrols it, the next ones sign in with the password and a TOTP code.
 */
export async function signInAdmin(page: Page) {
  const saved = join(test.info().project.outputDir, 'browser-admin.json')
  if (!admin.secret) Object.assign(admin, recallAdmin(saved))
  if (!admin.secret) {
    const registration = await page.request.post('/api/users/first-register', {
      data: { email: admin.email, name: 'Administration navigateur', password: admin.password },
    })
    expect(registration.ok()).toBe(true)
    // Signed in by the password only: the administration first requires the TOTP enrolment.
    await page.goto('/admin')
    admin.secret = await enrolTotp(page)
    rememberAdmin(saved, admin)
    return
  }
  await page.goto('/admin/login')
  await page.waitForLoadState('networkidle')
  await page.getByLabel('E-mail').fill(admin.email)
  await page.getByLabel('Mot de passe', { exact: true }).fill(admin.password)
  await page.getByRole('button', { name: 'Se connecter' }).click()
  await expect(page).toHaveURL(/\/admin\/verify-totp/)
  await typeAcceptedCode(page, admin.secret, 'verify-totp')
}

export async function accessibilityViolations(page: Page) {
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
 * Payload's form-state answers held back (1.5 s by default), as on a slow CI runner. Payload sends
 * the form's state 250 ms after the last key, with `submitted` as it is then; an answer to such a
 * request that comes back after a refused save marks the field valid again and hides its message
 * (CI of 3 and 4 December 2026, reproduced this way). A test that checks a refused field calls this
 * first, so it always meets that ordering.
 */
export async function lateFormState(page: Page, ms = 1500) {
  await page.route(
    (url) => url.pathname.startsWith('/admin/'),
    async (route) => {
      const request = route.request()
      if (request.method() !== 'POST' || request.headers()['next-action'] === undefined)
        return route.continue()
      const response = await route.fetch()
      await new Promise((done) => setTimeout(done, ms))
      await route.fulfill({ response })
    },
  )
}
