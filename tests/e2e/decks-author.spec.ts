import { expect, test, type Page } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { siteAccountMessages as accountMessages } from '../../src/modules/accounts/site/messages'
import { catalogueMessages } from '../../src/modules/decks/catalogue-messages'
import { deckMessages } from '../../src/modules/decks/messages'
import { CATALOGUE_SEED } from '../support/catalogue-seed'
import { deckJson, editionArchive } from '../support/deck-archive'
import {
  accessibilityViolations,
  guardEveryPage,
  pageErrors,
  pageOverflow,
  signInAdmin,
} from './site-support'

guardEveryPage()

/** The last sign-in link emailed to `to` (the development server's mailbox, set by tests/run.mjs). */
function lastSignInLink(to: string): string {
  const file = process.env['ACCOUNTS_TEST_MAILBOX']
  if (!file) throw new Error('ACCOUNTS_TEST_MAILBOX absent : lancer la suite avec pnpm test')
  const url = readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { kind: string; to: string; url: string })
    .filter((mail) => mail.to === to && mail.kind === 'signInEmail')
    .at(-1)?.url
  if (!url) throw new Error(`Aucun lien de connexion pour ${to}`)
  return url
}

/** Signs in by magic link, through the accounts module's own page. */
async function signIn(page: Page, locale: 'fr' | 'en', email: string) {
  const t = accountMessages[locale].signIn
  await page.goto(`/${locale}/compte/connexion`)
  await page.waitForLoadState('networkidle')
  await page.getByLabel(t.email).fill(email)
  await page.getByRole('button', { name: t.submit }).click()
  await expect(page.getByRole('main').getByRole('status')).toHaveText(t.sent)
  await page.goto(lastSignInLink(email))
  await expect(page).toHaveURL(new RegExp(`/${locale}/compte$`))
}

async function noOverflowAt390(page: Page) {
  const size = page.viewportSize()
  await page.setViewportSize({ width: 390, height: 844 })
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow, page.url()).toBeLessThanOrEqual(0)
  if (size) await page.setViewportSize(size)
}

/**
 * Creates the deck in the « + Nouveau deck » dialog (no token is shown there), then its token from
 * « Publier hors de GitHub » on its page, shown once and hidden again. Ends on the deck's page.
 */
async function createDeckWithToken(page: Page, deckId: string): Promise<string> {
  const t = deckMessages.fr
  await page.getByRole('button', { name: t.space.newDeck }).click()
  await page.getByRole('dialog').getByRole('textbox', { name: t.space.deckIdLabel }).fill(deckId)
  await page
    .getByRole('dialog')
    .getByRole('combobox', { name: catalogueMessages.fr.tags.inputLabel })
    .fill('Test')
  await page.getByRole('dialog').getByRole('button', { name: t.space.newSubmit }).click()
  const created = page.getByRole('dialog', { name: t.space.createdTitle })
  await created.getByRole('link', { name: t.space.openDeck }).click()
  await page.waitForLoadState('networkidle')
  await page
    .getByRole('region', { name: t.token.sectionTitle })
    .getByRole('button', { name: t.token.create })
    .click()
  const token = await page
    .getByRole('dialog', { name: t.token.newTitle })
    .getByRole('textbox', { name: t.token.label })
    .inputValue()
  await page.getByRole('button', { name: t.token.hide }).click()
  return token
}

const suffix = () => randomBytes(3).toString('hex')
const { long } = CATALOGUE_SEED

test('espace auteur : redirection vers la connexion sans session', async ({ page }) => {
  await page.goto('/fr/compte/decks')
  await expect(page).toHaveURL(/\/fr\/compte\/connexion$/)
  await page.goto('/en/compte/decks/verbs')
  await expect(page).toHaveURL(/\/en\/compte\/connexion$/)
})

test('espace auteur : pseudo, deck, jeton copié, publication, validation par l’admin', async ({
  page,
  browser,
  context,
}) => {
  const t = deckMessages.fr
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await signIn(page, 'fr', `author-${suffix()}@example.test`)

  // Handle: refused, then chosen. The account page leads to the author space.
  await page
    .getByRole('navigation', { name: accountMessages.fr.account.linksLabel })
    .getByRole('link', { name: t.space.nav })
    .click()
  await expect(page).toHaveURL(/\/fr\/compte\/decks$/)
  await page.waitForLoadState('networkidle')
  await expect(page.getByRole('heading', { level: 1, name: t.space.title })).toBeVisible()
  // No handle yet: the header's menu is « Compte ».
  const banner = page.getByRole('banner')
  await expect(banner.getByRole('button', { name: /^Compte/ })).toBeVisible()
  expect(await accessibilityViolations(page)).toEqual([])
  const handleField = page.getByRole('textbox', { name: t.space.handleLabel })
  await handleField.fill('A!')
  await page.getByRole('button', { name: t.space.handleSubmit }).click()
  await expect(page.getByText(t.space.handleErrors.invalid_handle)).toBeVisible()
  expect(await accessibilityViolations(page)).toEqual([])
  const handle = `auteur-${suffix()}`
  await handleField.fill(handle)
  await page.getByRole('button', { name: t.space.handleSubmit }).click()
  await expect(page.getByRole('main').getByText(handle, { exact: true })).toBeVisible()
  // The header now names the menu after the handle, from the page's refresh.
  await expect(banner.getByRole('button', { name: new RegExp(`^${handle}`) })).toBeVisible()
  await banner.getByRole('button', { name: new RegExp(`^${handle}`) }).click()
  await expect(banner.getByRole('link', { name: t.space.nav, exact: true })).toHaveAttribute(
    'href',
    '/fr/compte/decks',
  )
  expect(await accessibilityViolations(page)).toEqual([])
  await page.keyboard.press('Escape')
  await expect(page.getByText(t.space.noDecks)).toBeVisible()

  // A deck: the dialog says it is created and leads to its page; no token is shown.
  await expect(page.getByRole('button', { name: t.space.newSubmit })).toHaveCount(0)
  await page.getByRole('button', { name: t.space.newDeck }).click()
  await page.getByRole('dialog').getByRole('textbox', { name: t.space.deckIdLabel }).fill('verbs')
  await page
    .getByRole('dialog')
    .getByRole('combobox', { name: catalogueMessages.fr.tags.inputLabel })
    .fill('Test')
  await page.getByRole('dialog').getByRole('button', { name: t.space.newSubmit }).click()
  const created = page.getByRole('dialog', { name: t.space.createdTitle })
  await expect(created).toContainText(t.space.created('verbs'))
  await expect(created.getByRole('link', { name: t.space.openDeck })).toHaveAttribute(
    'href',
    '/fr/compte/decks/verbs',
  )
  await expect(page.getByRole('textbox', { name: t.token.label })).toHaveCount(0)
  expect(await page.content()).not.toContain('enk_')
  expect(await accessibilityViolations(page)).toEqual([])
  await noOverflowAt390(page)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'verbs' })).toBeVisible()
  await page.reload()
  // The list: its status pill, and the sidebar of the author space (tabs at 390 px).
  const account = accountMessages.fr.account
  const sidebar = page.getByRole('navigation', { name: account.linksLabel })
  await expect(sidebar.getByRole('link', { name: t.space.nav })).toHaveAttribute(
    'aria-current',
    'page',
  )
  await expect(sidebar.getByRole('link', { name: account.nav.account })).toHaveAttribute(
    'href',
    '/fr/compte',
  )
  await expect(page.getByRole('listitem').filter({ hasText: t.space.noVersion })).toContainText(
    t.awaitingFirstVersion,
  )
  await page.emulateMedia({ colorScheme: 'dark' })
  // Reloaded: axe would otherwise measure colours still transitioning to the dark theme.
  await page.reload()
  expect(await accessibilityViolations(page)).toEqual([])
  await page.emulateMedia({ colorScheme: 'light' })
  await page.reload()

  // Before any version: the 3-step guide, with the hub's address to copy.
  await page.getByRole('link', { name: 'verbs' }).click()
  await expect(page).toHaveURL(/\/fr\/compte\/decks\/verbs$/)
  const guide = page.getByRole('region', { name: t.deck.guideTitle })
  await expect(guide).toBeVisible()
  const hubOrigin = new URL(page.url()).origin
  await expect(guide.getByTestId('hub-url')).toHaveText(hubOrigin)
  await guide.getByRole('button', { name: t.token.copy }).click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(hubOrigin)
  await expect(guide.getByRole('link', { name: t.deck.guideLink })).toHaveAttribute(
    'href',
    '/fr/guide/publier-avec-github',
  )
  expect(await accessibilityViolations(page)).toEqual([])
  await noOverflowAt390(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  // Reloaded: axe would otherwise measure colours still transitioning to the dark theme.
  await page.reload()
  expect(await accessibilityViolations(page)).toEqual([])
  await page.emulateMedia({ colorScheme: 'light' })
  await page.reload()

  // « Publier hors de GitHub »: no token yet; « Créer un jeton » shows one once, copied.
  const outside = page.getByRole('region', { name: t.token.sectionTitle })
  await expect(outside.getByText(t.token.none)).toBeVisible()
  await outside.getByRole('button', { name: t.token.create }).click()
  const tokenField = page.getByRole('textbox', { name: t.token.label })
  await expect(tokenField).toHaveValue(/^enk_[A-Za-z0-9_-]{43}$/)
  const token = await tokenField.inputValue()
  expect(page.url()).not.toContain(token)
  await page
    .getByRole('dialog', { name: t.token.newTitle })
    .getByRole('button', { name: t.token.copy })
    .click()
  await expect(page.getByText(t.token.copied)).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(token)
  expect(await accessibilityViolations(page)).toEqual([])
  await noOverflowAt390(page)
  await expect(page.getByRole('dialog', { name: t.token.newTitle })).toContainText(t.token.warning)
  // Shown once: neither Escape nor a click beside the dialog closes it, the token would be lost.
  await page.keyboard.press('Escape')
  await page.mouse.click(4, 4)
  await expect(page.getByRole('dialog', { name: t.token.newTitle })).toBeVisible()
  await expect(tokenField).toHaveValue(token)
  await page.getByRole('button', { name: t.token.hide }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: t.token.label })).toHaveCount(0)
  expect(await page.content()).not.toContain(token)
  await page.reload()
  expect(await page.content()).not.toContain(token)
  await expect(
    page.getByRole('region', { name: t.token.sectionTitle }).getByRole('button', {
      name: t.token.revoke,
    }),
  ).toBeVisible()
  await page.getByRole('navigation', { name: t.deck.breadcrumb }).getByRole('link').click()
  await expect(page).toHaveURL(/\/fr\/compte\/decks$/)

  // The CI publishes with the copied token: the deck awaits review.
  const published = await page.request.post('/api/envois/publish/en', {
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/gzip' },
    data: await editionArchive(deckJson({ id: 'verbs', edition: 'en', version: '2026-11-26-e2e' })),
  })
  expect(published.status(), await published.text()).toBe(200)
  expect(((await published.json()) as { status: string }).status).toBe('pending_review')

  await page.getByRole('link', { name: 'verbs' }).click()
  await expect(page).toHaveURL(/\/fr\/compte\/decks\/verbs$/)
  await expect(page.getByTestId('deck-status')).toHaveText(t.status.pending)
  // A version is in: the guide gives way to the versions.
  await expect(page.getByRole('region', { name: t.deck.guideTitle })).toHaveCount(0)
  await expect(page.getByRole('cell', { name: '2026-11-26-e2e' })).toBeVisible()
  await expect(page.getByText('<edition>')).toHaveCount(0)
  const origin = new URL(page.url()).origin
  await expect(page.getByText(`${origin}/d/${handle}/verbs/en/`, { exact: true })).toBeVisible()
  await expect(page.getByText('ENGRAMI_TOKEN', { exact: true })).toBeVisible()
  await expect(page.getByText('ENGRAMI_HUB_URL', { exact: true })).toBeVisible()
  expect(await accessibilityViolations(page)).toEqual([])
  await noOverflowAt390(page)
  // Confirmation steps are part of the page too.
  await page.getByRole('button', { name: t.token.revoke }).click()
  await expect(page.getByText(t.token.revokeQuestion)).toBeFocused()
  expect(await accessibilityViolations(page)).toEqual([])
  await page.getByRole('button', { name: t.token.cancel }).click()

  // An administrator validates it from the dashboard.
  const adminContext = await browser.newContext({ locale: 'fr-FR' })
  try {
    const admin = await adminContext.newPage()
    await signInAdmin(admin)
    await admin.goto('/admin')
    await admin.waitForLoadState('networkidle')
    const panel = admin.getByRole('region', { name: 'Decks en attente de validation' })
    await panel.getByRole('button', { name: `Valider ${handle}/verbs` }).click()
    await expect(panel.getByRole('status').filter({ hasText: 'publié' })).toBeVisible()
  } finally {
    await adminContext.close()
  }

  await page.reload()
  await expect(page.getByTestId('deck-status')).toHaveText(t.status.approved)
  // The « Publié » pill, in both themes.
  expect(await accessibilityViolations(page)).toEqual([])
  await page.emulateMedia({ colorScheme: 'dark' })
  // Reloaded: axe would otherwise measure colours still transitioning to the dark theme.
  await page.reload()
  expect(await accessibilityViolations(page)).toEqual([])
  await page.emulateMedia({ colorScheme: 'light' })
  await page.reload()
  const served = await page.request.get(`/d/${handle}/verbs/en/deck.json`)
  expect(served.status()).toBe(200)

  // An add-on install is counted (the browser stage flushes every 300 ms): the author's
  // « Statistiques » show it, in both themes and without a violation.
  const counted = await page.request.get(`/d/${handle}/verbs/en/deck.json`, {
    headers: { 'User-Agent': 'Engrami', 'X-Engrami-Fetch': 'install' },
  })
  expect(counted.status()).toBe(200)
  const statistics = page.getByRole('region', { name: t.deck.stats.title })
  await expect(async () => {
    await page.reload()
    const since = statistics.getByRole('group', { name: t.deck.stats.allTime })
    // The « 1 » is the « Installations » figure itself: its dd, next to its dt.
    const installs = since.locator('dt', { hasText: t.deck.stats.installs })
    await expect(installs.locator('xpath=following-sibling::dd')).toHaveText('1', {
      timeout: 1000,
    })
  }).toPass({ timeout: 5000 })
  expect(await accessibilityViolations(page)).toEqual([])
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.reload()
  expect(await accessibilityViolations(page)).toEqual([])
  await page.emulateMedia({ colorScheme: 'light' })
  await page.reload()

  // Another author, with a handle and a deck space of their own, cannot see this deck's
  // statistics: its page is not found.
  const otherContext = await browser.newContext({ locale: 'fr-FR' })
  try {
    const other = await otherContext.newPage()
    await signIn(other, 'fr', `other-${suffix()}@example.test`)
    await other.goto('/fr/compte/decks')
    await other.waitForLoadState('networkidle')
    const otherHandle = `autre-${suffix()}`
    await other.getByRole('textbox', { name: t.space.handleLabel }).fill(otherHandle)
    await other.getByRole('button', { name: t.space.handleSubmit }).click()
    await expect(other.getByRole('main').getByText(otherHandle, { exact: true })).toBeVisible()
    const answer = await other.goto('/fr/compte/decks/verbs')
    expect(answer?.status()).toBe(404)
    await expect(other.getByRole('region', { name: t.deck.stats.title })).toHaveCount(0)
  } finally {
    await otherContext.close()
  }

  // Regenerating gives a new token, shown once; the old one no longer publishes.
  await page.getByRole('button', { name: t.token.regenerate }).click()
  await page.getByRole('button', { name: t.token.regenerateConfirm }).click()
  const regenerated = page.getByRole('dialog', { name: t.token.newTitle })
  await expect(regenerated.getByRole('textbox', { name: t.token.label })).toHaveValue(/^enk_/)
  expect(await regenerated.getByRole('textbox', { name: t.token.label }).inputValue()).not.toBe(
    token,
  )
  const stale = await page.request.post('/api/envois/publish/en', {
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/gzip' },
    data: await editionArchive(deckJson({ id: 'verbs', edition: 'en', version: '2026-11-27-e2e' })),
  })
  expect(stale.status()).toBe(401)
})

test('un administrateur aussi connecté comme visiteur : son menu, puis son espace auteur', async ({
  page,
}) => {
  await signInAdmin(page)
  await signIn(page, 'fr', `admin-visitor-${suffix()}@example.test`)
  const banner = page.getByRole('banner')
  await expect(banner.getByRole('link', { name: 'Connexion' })).toHaveCount(0)
  await expect(banner.getByRole('button', { name: /^Compte/ })).toBeVisible()
  // The same on a page of the site layer, and the sign-in page still sends them to their account.
  await page.goto('/fr/mentions-legales')
  await expect(banner.getByRole('button', { name: /^Compte/ })).toBeVisible()
  await page.goto('/fr/compte/connexion')
  await expect(page).toHaveURL(/\/fr\/compte$/)
  // « Espace auteur », from the header's menu and from the account navigation, opens the author space.
  const mine = deckMessages.fr.space.title
  await banner.getByRole('button', { name: /^Compte/ }).click()
  await banner.getByRole('link', { name: deckMessages.fr.space.nav, exact: true }).click()
  await expect(page).toHaveURL(/\/fr\/compte\/decks$/)
  await expect(page.getByRole('heading', { level: 1, name: mine })).toBeVisible()
  await page.goto('/fr/compte')
  await page
    .getByRole('navigation', { name: accountMessages.fr.account.linksLabel })
    .getByRole('link', { name: deckMessages.fr.space.nav, exact: true })
    .click()
  await expect(page).toHaveURL(/\/fr\/compte\/decks$/)
  await expect(page.getByRole('heading', { level: 1, name: mine })).toBeVisible()
  // Their pending deck: the page and each preview frame are read as the visitor author, though
  // every request also carries the administrator's cookie.
  const t = deckMessages.fr
  const handle = `admin-${suffix()}`
  await page.goto('/fr/compte/decks')
  await page.waitForLoadState('networkidle')
  await page.getByRole('textbox', { name: t.space.handleLabel }).fill(handle)
  await page.getByRole('button', { name: t.space.handleSubmit }).click()
  await expect(page.getByRole('main').getByText(handle, { exact: true })).toBeVisible()
  const token = await createDeckWithToken(page, 'verbs')
  const published = await page.request.post('/api/envois/publish/en', {
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/gzip' },
    data: await editionArchive(
      deckJson({ id: 'verbs', edition: 'en', version: '2026-11-26-adm', media: false }),
    ),
  })
  expect(published.status(), await published.text()).toBe(200)
  const deckPage = await page.goto(`/fr/d/${handle}/verbs`)
  expect(deckPage?.status()).toBe(200)
  await page.locator('iframe[src*="/en/0/front?"]').scrollIntoViewIfNeeded()
  await expect(page.frameLocator('iframe[src*="/en/0/front?"]').locator('body')).toContainText(
    'Front',
  )

  // The administration still sees an administrator.
  await page.goto('/admin')
  await expect(page).not.toHaveURL(/\/admin\/login/)
})

test('author space in English', async ({ page }) => {
  const t = deckMessages.en
  await signIn(page, 'en', `author-en-${suffix()}@example.test`)
  await page.goto('/en/compte/decks')
  await expect(page.getByRole('heading', { level: 1, name: t.space.title })).toBeVisible()
  await expect(page.getByRole('heading', { level: 2, name: t.space.handleTitle })).toBeVisible()
  expect(await accessibilityViolations(page)).toEqual([])
  await noOverflowAt390(page)
  // Under 768 px the sidebar is a row of tabs above the page.
  await page.setViewportSize({ width: 390, height: 844 })
  const tabs = page.getByRole('navigation', { name: accountMessages.en.account.linksLabel })
  await expect(tabs.getByRole('link', { name: accountMessages.en.account.nav.guide })).toBeVisible()
  expect(await accessibilityViolations(page)).toEqual([])
  await page.emulateMedia({ colorScheme: 'dark' })
  // Reloaded: axe would otherwise measure colours still transitioning to the dark theme.
  await page.reload()
  expect(await accessibilityViolations(page)).toEqual([])
  // Another author's deck, or none: not found, nothing revealed.
  const missing = await page.goto('/en/compte/decks/nobody-s-deck')
  expect(missing?.status()).toBe(404)
})

/** The header as the server sent it, before any script runs: what the visitor sees first. */
async function serverHeader(page: Page, path: string) {
  const html = await (await page.request.get(path)).text()
  return html.slice(html.indexOf('<header'), html.indexOf('</header>'))
}

/** Opens `path` and lets it hydrate: no script error, no hydration mismatch. */
async function hydrated(page: Page, path: string) {
  const errors = pageErrors(page)
  await page.goto(path)
  await page.waitForLoadState('networkidle')
  expect(errors, path).toEqual([])
}

test('en-tête : non connecté, sans pseudo, avec pseudo, administrateur — rendu serveur, sans erreur d’hydratation', async ({
  page,
  browser,
}) => {
  const signInLink = 'href="/fr/compte/connexion"'
  // Signed out: « Connexion », in the HTML itself.
  expect(await serverHeader(page, '/fr')).toContain(signInLink)
  for (const path of ['/fr', '/fr/decks', '/fr/guide']) await hydrated(page, path)

  // Signed in without a handle: the menu « Compte », never « Connexion » first.
  await signIn(page, 'fr', `header-${suffix()}@example.test`)
  const noHandle = await serverHeader(page, '/fr/decks')
  expect(noHandle).not.toContain(signInLink)
  expect(noHandle).toMatch(/class="account-name">Compte</)
  for (const path of ['/fr', '/fr/decks', '/fr/compte', '/fr/compte/decks'])
    await hydrated(page, path)

  // With a handle (the longest allowed): the menu carries it.
  const handle = `pseudo-tres-long-auteur-${suffix()}`
  expect(handle).toHaveLength(30)
  await page.goto('/fr/compte/decks')
  await page.waitForLoadState('networkidle')
  await page.getByRole('textbox', { name: deckMessages.fr.space.handleLabel }).fill(handle)
  await page.getByRole('button', { name: deckMessages.fr.space.handleSubmit }).click()
  await expect(page.getByRole('main').getByText(handle, { exact: true })).toBeVisible()
  expect(await serverHeader(page, '/fr/guide')).toContain(`class="account-name">${handle}<`)
  for (const path of ['/fr', '/en/decks', '/fr/compte/decks']) await hydrated(page, path)

  // An administrator only (no visitor session): « Connexion », the administration is elsewhere.
  const adminContext = await browser.newContext({ locale: 'fr-FR' })
  try {
    const admin = await adminContext.newPage()
    await signInAdmin(admin)
    expect(await serverHeader(admin, '/fr')).toContain(signInLink)
    await hydrated(admin, '/fr')
    await expect(admin.getByRole('banner').getByRole('link', { name: 'Connexion' })).toBeVisible()
  } finally {
    await adminContext.close()
  }
})

test('espace auteur à 390 px : nom de 80 caractères, pseudo de 30, identifiant de 100, longue adresse d’édition', async ({
  page,
}) => {
  const t = deckMessages.fr
  await signIn(page, 'fr', `long-${suffix()}@example.test`)
  await page.goto('/fr/compte/decks')
  await page.waitForLoadState('networkidle')
  const handle = `pseudo-tres-long-auteur-${suffix()}`
  await page.getByRole('textbox', { name: t.space.handleLabel }).fill(handle)
  await page.getByRole('button', { name: t.space.handleSubmit }).click()
  await expect(page.getByRole('main').getByText(handle, { exact: true })).toBeVisible()
  const deckId = `${'tres-long-'.repeat(10).slice(0, 99)}9`
  expect(deckId).toHaveLength(100)
  const token = await createDeckWithToken(page, deckId)
  // An 80-character name, as the CI's deck.json gives it.
  const longDeck = deckJson({ id: deckId, edition: 'en', version: '2026-11-26-long' })
  longDeck.deck.name = long.name
  const published = await page.request.post('/api/envois/publish/en', {
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/gzip' },
    data: await editionArchive(longDeck),
  })
  expect(published.status(), await published.text()).toBe(200)

  const origin = new URL(page.url()).origin
  for (const path of ['/fr/compte/decks', `/fr/compte/decks/${deckId}`]) {
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      await page.setViewportSize({ width: 1280, height: 720 })
      await page.goto(path)
      await page.waitForLoadState('networkidle')
      // The tab names the deck on its own page, and stays « Mes decks » on the list.
      if (path.endsWith(deckId)) await expect(page).toHaveTitle(new RegExp(`^${deckId} · `))
      // The header's menu, named after the long handle, keeps to the bar on a computer.
      await expect(
        page.getByRole('banner').getByRole('button', { name: new RegExp(`^${handle}`) }),
      ).toBeVisible()
      expect(await pageOverflow(page), `${path} ${scheme} ordinateur`).toBeLessThanOrEqual(0)
      await page.setViewportSize({ width: 390, height: 844 })
      if (path.endsWith(deckId)) {
        await expect(
          page.getByText(`${origin}/d/${handle}/${deckId}/en/`, { exact: true }),
        ).toBeVisible()
        // The statistics section, with its chart and tables, stays inside the screen.
        await expect(page.getByRole('region', { name: t.deck.stats.title })).toBeVisible()
      } else
        await expect(
          page.getByRole('listitem').filter({ has: page.getByRole('link', { name: long.name }) }),
        ).toContainText(deckId)
      expect(await pageOverflow(page), `${path} ${scheme}`).toBeLessThanOrEqual(0)
      expect(await accessibilityViolations(page), `${path} ${scheme}`).toEqual([])
      // The mobile menu, with the handle at its head, open.
      await page.getByRole('banner').getByRole('button', { name: 'Menu' }).click()
      await expect(
        page.getByRole('banner').getByText(handle, { exact: true }).filter({ visible: true }),
      ).toHaveCount(1)
      expect(await pageOverflow(page), `${path} ${scheme} menu`).toBeLessThanOrEqual(0)
    }
  }
})

test('tags : l’auteur les choisit, un abonné en propose un, l’auteur l’accepte, l’administration fusionne', async ({
  page,
  browser,
}) => {
  const t = deckMessages.fr
  const tags = catalogueMessages.fr.tags
  const sfx = suffix()
  const own = `Langue ${sfx}`
  const proposed = `Conjugaison ${sfx}`
  const slugOf = (label: string) => label.toLowerCase().replace(/\s+/g, '-')

  // The author: a deck created with two tags, the second chosen among the suggestions.
  await signIn(page, 'fr', `tags-author-${sfx}@example.test`)
  await page.goto('/fr/compte/decks')
  await page.waitForLoadState('networkidle')
  const handle = `tags-${sfx}`
  await page.getByRole('textbox', { name: t.space.handleLabel }).fill(handle)
  await page.getByRole('button', { name: t.space.handleSubmit }).click()
  await expect(page.getByRole('main').getByText(handle, { exact: true })).toBeVisible()
  await page.getByRole('button', { name: t.space.newDeck }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox', { name: t.space.deckIdLabel }).fill('grammaire')
  const field = dialog.getByRole('combobox', { name: tags.inputLabel })
  // Nothing typed: refused under the field, before any request.
  await dialog.getByRole('button', { name: t.space.newSubmit }).click()
  await expect(dialog.getByText(tags.errors.too_few)).toBeVisible()
  await expect(field).toBeFocused()
  await field.fill(own)
  await field.press('Enter')
  await expect(dialog.getByRole('list', { name: tags.chosen })).toContainText(own)
  // « Test » exists (the other journeys' decks): suggested while typing.
  await field.pressSequentially('Tes')
  await dialog.getByRole('option', { name: 'Test', exact: true }).click()
  await expect(dialog.getByRole('list', { name: tags.chosen })).toContainText('Test')
  expect(await accessibilityViolations(page)).toEqual([])
  await dialog.getByRole('button', { name: t.space.newSubmit }).click()
  // No token at creation: the deck's page creates one.
  await page
    .getByRole('dialog', { name: t.space.createdTitle })
    .getByRole('link', { name: t.space.openDeck })
    .click()
  await page.waitForLoadState('networkidle')
  await page
    .getByRole('region', { name: t.token.sectionTitle })
    .getByRole('button', { name: t.token.create })
    .click()
  const token = await page.getByRole('textbox', { name: t.token.label }).inputValue()
  await page.getByRole('button', { name: t.token.hide }).click()
  const published = await page.request.post('/api/envois/publish/fr', {
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/gzip' },
    data: await editionArchive(
      deckJson({ id: 'grammaire', edition: 'fr', version: '2026-12-26-tags', media: false }),
    ),
  })
  expect(published.status(), await published.text()).toBe(200)

  // The author space edits the author's own tags (1 to 5).
  await page.goto('/fr/compte/decks/grammaire')
  const own_tags = page.getByRole('region', { name: t.deck.tagsTitle })
  await expect(own_tags.getByRole('list', { name: tags.chosen })).toContainText(own)
  await own_tags.getByRole('button', { name: tags.removeChip('Test') }).click()
  await own_tags.getByRole('button', { name: t.deck.tagsSave }).click()
  await expect(own_tags.getByRole('status')).toHaveText(t.deck.tagsSaved)
  // Still there once the action's refresh has settled: the form is not remounted by it.
  await page.waitForLoadState('networkidle')
  await expect(own_tags.getByRole('status')).toHaveText(t.deck.tagsSaved, { timeout: 1_000 })
  await expect(own_tags.getByRole('button', { name: tags.removeChip('Test') })).toHaveCount(0)
  await page.reload()
  await expect(own_tags.getByRole('list', { name: tags.chosen })).toHaveText(own)
  expect(await accessibilityViolations(page)).toEqual([])

  const adminContext = await browser.newContext({ locale: 'fr-FR' })
  const followerContext = await browser.newContext({ locale: 'fr-FR' })
  try {
    const admin = await adminContext.newPage()
    await signInAdmin(admin)
    await admin.goto('/admin')
    await admin.waitForLoadState('networkidle')
    const panel = admin.getByRole('region', { name: 'Decks en attente de validation' })
    await panel.getByRole('button', { name: `Valider ${handle}/grammaire` }).click()
    await expect(panel.getByRole('status').filter({ hasText: 'publié' })).toBeVisible()

    // A follower suggests a tag: it waits for the author.
    const follower = await followerContext.newPage()
    await signIn(follower, 'fr', `tags-follower-${sfx}@example.test`)
    const deckPath = `/fr/d/${handle}/grammaire`
    await follower.goto(deckPath)
    await follower.waitForLoadState('networkidle')
    const region = follower.getByRole('region', { name: tags.title })
    await expect(region.getByText(tags.followFirst)).toBeVisible()
    await follower.getByRole('button', { name: catalogueMessages.fr.deck.follow }).click()
    const suggestion = region.getByRole('textbox', { name: tags.suggestLabel })
    await expect(suggestion).toBeVisible()
    await suggestion.fill(proposed)
    await region.getByRole('button', { name: tags.suggestSubmit }).click()
    await expect(region.getByRole('status')).toHaveText(tags.proposedPending)
    await expect(region.getByRole('button', { name: tags.withdrawLabel(proposed) })).toBeVisible()
    expect(await accessibilityViolations(follower)).toEqual([])

    // The author accepts it: the deck shows it, linked to its tag page.
    await page.goto(deckPath)
    await page.waitForLoadState('networkidle')
    const authorRegion = page.getByRole('region', { name: tags.title })
    await expect(authorRegion).toContainText(tags.proposers(1))
    expect(await accessibilityViolations(page)).toEqual([])
    await authorRegion
      .getByRole('button', { name: tags.actionLabel(tags.accept, proposed) })
      .click()
    await expect(authorRegion.getByRole('status')).toHaveText(tags.accepted)
    const shownList = page.getByRole('list', { name: tags.listLabel })
    await expect(shownList.getByRole('link', { name: proposed })).toHaveAttribute(
      'href',
      `/fr/decks/tag/${slugOf(proposed)}`,
    )
    await noOverflowAt390(page)

    // The administration merges the suggested tag into the author's: its page moves there.
    // The list's link is followed by its address, not clicked: a click on it before Payload's list
    // has settled is lost (no navigation, the next step waits until the test's timeout), which a
    // slower browser shows (CI of 26 December 2026, reproduced with the CPU slowed 4 times).
    await admin.goto(`/admin/collections/tags?search=${encodeURIComponent(proposed)}`)
    const edit = await admin.getByRole('link', { name: proposed, exact: true }).getAttribute('href')
    expect(edit).toMatch(/^\/admin\/collections\/tags\/\d+$/)
    await admin.goto(edit ?? '')
    await admin.waitForLoadState('networkidle')
    const merged = admin.locator('#field-mergedInto')
    await merged.click()
    await admin.keyboard.type(own)
    await admin.locator('.rs__option', { hasText: own }).first().click()
    await admin.getByRole('button', { name: 'Sauvegarder' }).click()
    // Saved: the old address now moves for good (the hook ran the merge). The first request may be
    // the first visit of a tag page in the run: the test server compiles that route then (11.6 s
    // locally, shard 3/3 on 26 December 2026), so the wait leaves room for it.
    await expect(async () => {
      const moved = await page.request.get(`/fr/decks/tag/${slugOf(proposed)}`, { maxRedirects: 0 })
      expect(moved.status()).toBe(308)
    }).toPass({ timeout: 30_000 })
    await page.goto(`/fr/decks/tag/${slugOf(proposed)}`)
    await expect(page).toHaveURL(new RegExp(`/fr/decks/tag/${slugOf(own)}$`))
    await expect(page.getByRole('heading', { level: 1, name: own })).toBeVisible()
    await page.goto(deckPath)
    await expect(page.getByRole('list', { name: tags.listLabel })).not.toContainText(proposed)
    await expect(page.getByRole('list', { name: tags.listLabel })).toContainText(own)
  } finally {
    await adminContext.close()
    await followerContext.close()
  }
})
