import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { siteAccountMessages as accountMessages } from '../../src/modules/accounts/site/messages'
import { catalogueMessages } from '../../src/modules/decks/catalogue-messages'
import { deckMessages } from '../../src/modules/decks/messages'
import { languageName } from '../../src/modules/decks/ui/format'
import { CATALOGUE_SEED } from '../support/catalogue-seed'
import { accessibilityViolations, guardEveryPage, pageOverflow } from './site-support'

// « Suivre dans Anki » on a deck published by tests/e2e/decks-catalogue.setup.ts: signed out, the
// three steps ahead show and the button leads to the sign-in page, back to the same edition, which
// is then followed without a second click; the steps wait for an Anki and check themselves once one
// is connected. « Mes decks suivis » lists the edition until « Ne plus suivre ».
guardEveryPage()
const field = (value: unknown, key: string): string => {
  const result: unknown = Reflect.get(Object(value), key)
  return typeof result === 'string' ? result : ''
}
const { approved } = CATALOGUE_SEED

/** Axe-clean in light and dark, no horizontal scroll at 390 px. */
async function checkPage(page: Page) {
  const size = page.viewportSize()
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await page.reload()
    await page.waitForLoadState('networkidle')
    expect(await accessibilityViolations(page)).toEqual([])
    await page.setViewportSize({ width: 390, height: 844 })
    expect(await pageOverflow(page), page.url()).toBeLessThanOrEqual(0)
    if (size) await page.setViewportSize(size)
  }
  await page.emulateMedia({ colorScheme: 'light' })
}

for (const locale of ['fr', 'en'] as const)
  test(`follow an edition, find it in the followed decks, unfollow it (${locale})`, async ({
    page,
  }) => {
    const t = catalogueMessages[locale].deck
    const f = deckMessages[locale].follows
    // The edition not shown by default, to check that the sign-in comes back to it.
    const edition = locale === 'fr' ? 'en' : 'fr'
    const name = edition === 'fr' ? 'Verbes irréguliers' : 'Irregular verbs'
    const deckPath = `/${locale}/d/${approved.handle}/${approved.deckId}?edition=${edition}`
    await page.goto(deckPath)
    await page.waitForLoadState('networkidle')
    const follow = page.getByRole('region', { name: t.followTitle })
    await expect(follow.getByTestId(`address-${edition}`)).toBeAttached()
    await expect(follow.getByRole('button', { name: t.follow })).toHaveCount(0)
    await expect(follow.getByRole('region', { name: t.steps.title })).toBeVisible()
    await follow.getByRole('link', { name: t.followSignIn }).click()
    await page.waitForLoadState('networkidle')

    const signIn = accountMessages[locale].signIn
    const email = `follow-${locale}-${Date.now()}@example.test`
    await page.getByLabel(signIn.email).fill(email)
    await page.getByRole('button', { name: signIn.submit }).click()
    await expect(page.getByRole('main').getByRole('status')).toHaveText(signIn.sent)
    const file = process.env['ACCOUNTS_TEST_MAILBOX']
    if (!file) throw new Error('Mailbox missing')
    const mails = readFileSync(file, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as unknown)
    await page.goto(field(mails.filter((mail) => field(mail, 'to') === email).at(-1), 'url'))
    // Back on the edition, already followed: no second click, and `?suivre=1` is dropped from the
    // address (a reload after « Ne plus suivre » must not follow again).
    await expect(follow.getByText(t.following, { exact: true })).toBeVisible()
    await expect(page).toHaveURL(
      new RegExp(
        `/${locale}/d/${approved.handle}/${approved.deckId}\\?edition=${edition}#deck-follow$`,
      ),
    )
    await page.waitForLoadState('networkidle')
    const steps = follow.getByRole('region', { name: t.steps.queuedTitle })
    await expect(steps.getByTestId('addon-code')).toHaveText('33416300')
    await expect(steps.getByText(t.steps.waiting)).toBeVisible()
    await checkPage(page)

    // Anki connects (« Se connecter… », « Autoriser », then its token): the steps check themselves.
    const grant: unknown = await (
      await page.request.post('/api/anki/device', {
        data: { device_name: `Anki ${locale}` },
        headers: { 'Accept-Language': locale },
      })
    ).json()
    const anki = await page.context().newPage()
    await anki.goto(field(grant, 'verification_uri_complete'))
    await anki
      .getByRole('button', { name: deckMessages[locale].devices.approve, exact: true })
      .click()
    await expect(anki.getByRole('main').getByRole('status')).toHaveText(
      deckMessages[locale].devices.approved,
    )
    await anki.close()
    // Back on the deck page's tab (it asks again when shown).
    await page.bringToFront()
    const issued = await page.request.post('/api/anki/token', {
      data: { device_code: field(grant, 'device_code') },
    })
    expect(issued.status()).toBe(200)
    await expect(steps.getByText(t.steps.done)).toBeVisible({ timeout: 15_000 })
    await expect(steps.locator('li[data-done="true"]')).toHaveCount(3)
    await expect(follow.getByRole('button', { name: t.unfollow })).toBeVisible()
    await expect(follow.getByTestId(`address-${edition}`)).toBeAttached()
    await checkPage(page)
    // Still followed after the reloads.
    await expect(follow.getByRole('button', { name: t.unfollow })).toBeVisible()
    // Arriving from another site (a shared link, a cross-site navigation): the page still shows
    // the visitor's own state, as the header does, never « Se connecter pour suivre ».
    const shared = new URL(deckPath, page.url()).href
    await page.route('https://ailleurs.example/', (route) =>
      route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<a href="${shared}">shared link</a>`,
      }),
    )
    await page.goto('https://ailleurs.example/')
    await page.getByRole('link', { name: 'shared link' }).click()
    await page.waitForLoadState('networkidle')
    await expect(follow.getByRole('button', { name: t.unfollow })).toBeVisible()
    await expect(follow.getByRole('link', { name: t.followSignIn })).toHaveCount(0)

    // The account page leads to the followed decks and to the connected devices.
    await page.goto(`/${locale}/compte`)
    await page.waitForLoadState('networkidle')
    const accountNav = page.getByRole('navigation', {
      name: accountMessages[locale].account.linksLabel,
    })
    await expect(
      accountNav.getByRole('link', { name: deckMessages[locale].devices.nav }),
    ).toBeVisible()
    await accountNav.getByRole('link', { name: f.nav }).click()
    await expect(page).toHaveURL(new RegExp(`/${locale}/compte/suivis$`))
    const row = page.getByTestId(`follow-${approved.deckId}-${edition}`)
    await expect(row.getByRole('link', { name })).toBeVisible()
    await checkPage(page)

    await row
      .getByRole('button', { name: f.unfollowLabel(name, languageName(locale, edition)) })
      .click()
    await expect(page.getByText(f.empty)).toBeVisible()
    await checkPage(page)
    await page.goto(deckPath)
    await page.waitForLoadState('networkidle')
    await expect(follow.getByRole('button', { name: t.follow })).toBeVisible()
  })
