import { expect, test, type Browser, type Locator, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { siteAccountMessages as accountMessages } from '../../src/modules/accounts/site/messages'
import { catalogueMessages } from '../../src/modules/decks/catalogue-messages'
import { deckMessages } from '../../src/modules/decks/messages'
import { CATALOGUE_SEED } from '../support/catalogue-seed'
import { accessibilityViolations, guardEveryPage, pageOverflow, signInAdmin } from './site-support'

// « Avis » on the approved deck published by tests/e2e/decks-catalogue.setup.ts (two shown reviews,
// 3.5 out of 5, and a hidden one): the journey of a new reader, then the administrator hiding a
// reported review. Serial: both tests act on the same deck, and the English one only reads.
guardEveryPage()
test.describe.configure({ mode: 'serial' })
// The French journey signs in, rates, reports, moderates and deletes, in both themes.
test.setTimeout(240_000)

const field = (value: unknown, key: string): string => {
  const result: unknown = Reflect.get(Object(value), key)
  return typeof result === 'string' ? result : ''
}
const { approved, ratings: seeded } = CATALOGUE_SEED
const deckPath = (locale: 'fr' | 'en') => `/${locale}/d/${approved.handle}/${approved.deckId}`

/**
 * Axe-clean in light and dark, no horizontal scroll at 390 px. The page is reloaded for each theme
 * (axe would measure colours still changing), then `prepare` brings it back to the state to check.
 */
async function checkPage(page: Page, prepare?: () => Promise<void>) {
  const size = page.viewportSize()
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await page.reload()
    await page.waitForLoadState('networkidle')
    await prepare?.()
    expect(await accessibilityViolations(page), colorScheme).toEqual([])
    await page.setViewportSize({ width: 390, height: 844 })
    expect(await pageOverflow(page), page.url()).toBeLessThanOrEqual(0)
    if (size) await page.setViewportSize(size)
  }
  await page.emulateMedia({ colorScheme: 'light' })
}

/** The sign-in link mailed to `email`. */
function mailedLink(email: string): string {
  const file = process.env['ACCOUNTS_TEST_MAILBOX']
  if (!file) throw new Error('Mailbox missing')
  const mails = readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as unknown)
  return field(mails.filter((mail) => field(mail, 'to') === email).at(-1), 'url')
}

/** An administrator hides the review of `handle` from « Avis signalés » (own browser context). */
async function hideReported(browser: Browser, handle: string, reason: string) {
  const context = await browser.newContext({ locale: 'fr-FR' })
  try {
    const admin = await context.newPage()
    await signInAdmin(admin)
    await admin.goto('/admin')
    await admin.waitForLoadState('networkidle')
    const panel = admin.getByRole('region', { name: 'Avis signalés' })
    const row = panel.getByRole('listitem', { name: `Avis de ${handle}` })
    await row.getByRole('button', { name: `Masquer l’avis de ${handle}` }).click()
    await row.getByLabel('Raison du masquage').fill(reason)
    await row.getByRole('button', { name: 'Confirmer le masquage' }).click()
    await expect(panel.getByRole('status').filter({ hasText: 'Avis masqué.' })).toBeVisible()
  } finally {
    await context.close()
  }
}

test('avis : lire, noter, signaler, modération, supprimer (fr)', async ({ page, browser }) => {
  const t = catalogueMessages.fr.ratings
  const d = catalogueMessages.fr.deck
  const signIn = accountMessages.fr.signIn
  const reviews = (): Locator => page.getByRole('region', { name: t.title })

  // Signed out: the seeded reviews, never the hidden one.
  await page.goto(`${deckPath('fr')}?edition=fr`)
  await page.waitForLoadState('networkidle')
  await expect(reviews().getByText(t.summary('3,5', 2), { exact: true })).toBeVisible()
  await expect(reviews().getByText(seeded.noe.handle, { exact: true })).toBeVisible()
  await expect(reviews().getByText(seeded.ines.handle, { exact: true })).toBeVisible()
  await expect(page.getByText(seeded.zoe.body)).toHaveCount(0)
  await expect(page.getByText(seeded.zoe.handle)).toHaveCount(0)
  // A page past the last one shows the last (here the only one): every shown review is there, and
  // the list is not empty.
  await page.goto(`${deckPath('fr')}?edition=fr&avis=999`)
  await expect(reviews().getByRole('article')).toHaveCount(2)
  await expect(reviews().getByText(seeded.noe.handle, { exact: true })).toBeVisible()
  await expect(reviews().getByText(seeded.ines.handle, { exact: true })).toBeVisible()
  await expect(reviews().getByText(t.summary('3,5', 2), { exact: true })).toBeVisible()
  await page.goto(`${deckPath('fr')}?edition=fr`)

  // Sign in through the section's own link, which comes back to it.
  await reviews().getByRole('link', { name: t.signInLink }).click()
  await page.waitForLoadState('networkidle')
  const email = `avis-fr-${Date.now()}@example.test`
  await page.getByLabel(signIn.email).fill(email)
  await page.getByRole('button', { name: signIn.submit }).click()
  await expect(page.getByRole('main').getByRole('status')).toHaveText(signIn.sent)
  await page.goto(mailedLink(email))
  await expect(page).toHaveURL(new RegExp(`${deckPath('fr')}\\?edition=fr`))
  await page.waitForLoadState('networkidle')

  // Not following yet, then following without a handle, then the rating form.
  await expect(reviews().getByText(t.followFirst)).toBeVisible()
  await page
    .getByRole('region', { name: d.followTitle })
    .getByRole('button', { name: d.follow })
    .click()
  await expect(reviews().getByText(t.handleFirst)).toBeVisible()
  await reviews().getByLabel(deckMessages.fr.space.handleLabel).fill(`avis-fr-${Date.now()}`)
  await reviews().getByRole('button', { name: deckMessages.fr.space.handleSubmit }).click()
  await expect(reviews().getByRole('button', { name: t.publish })).toBeVisible()

  await reviews().getByText(t.starOption(4), { exact: true }).click()
  await reviews().getByLabel(t.commentLabel).fill('Bien\nfait')
  await reviews().getByRole('button', { name: t.publish }).click()
  await expect(reviews().getByText(t.summary('3,7', 3), { exact: true })).toBeVisible()
  await expect(reviews().getByText('Bien fait', { exact: true })).toBeVisible()
  expect(await reviews().getByText('Bien fait', { exact: true }).innerText()).toBe('Bien\nfait')
  await expect(reviews().getByText(t.yours)).toBeVisible()

  // Report another reader's review.
  const noe = reviews().getByRole('article', { name: seeded.noe.handle })
  const openReport = async () => {
    await noe.getByText(t.report, { exact: true }).click()
    await noe.getByLabel(t.reportReason).selectOption({ label: t.reasons.spam })
    await expect(noe.getByLabel(t.reportReason)).toHaveValue('spam')
  }
  // The own review shown and the report form open, in both themes.
  await checkPage(page, openReport)
  await noe.getByRole('button', { name: t.reportSubmit }).click()
  await expect(noe.getByText(t.reported)).toBeVisible()
  await checkPage(page)

  // The administrator hides the reported review: it leaves the page.
  await hideReported(browser, seeded.noe.handle, 'Test e2e')
  await page.reload()
  await page.waitForLoadState('networkidle')
  await expect(reviews().getByText(seeded.noe.handle)).toHaveCount(0)
  await expect(reviews().getByText(t.summary('3,0', 2), { exact: true })).toBeVisible()

  // Delete the own review, with the inline confirmation.
  await reviews().getByRole('button', { name: t.delete }).click()
  await reviews().getByRole('button', { name: t.deleteYes }).click()
  await expect(reviews().getByRole('button', { name: t.publish })).toBeVisible()
  await expect(reviews().getByText(t.summary('2,0', 1), { exact: true })).toBeVisible()
})

test('avis : lecture sans compte (en)', async ({ page }) => {
  const t = catalogueMessages.en.ratings
  await page.goto(`${deckPath('en')}?edition=fr`)
  await page.waitForLoadState('networkidle')
  const reviews = page.getByRole('region', { name: t.title })
  await expect(reviews.getByText(t.summary('2.0', 1), { exact: true })).toBeVisible()
  await expect(reviews.getByText(seeded.ines.handle, { exact: true })).toBeVisible()
  await expect(reviews.getByText(t.signIn)).toBeVisible()
  await checkPage(page)
})
