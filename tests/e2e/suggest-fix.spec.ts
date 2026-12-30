import { expect, test, type Page } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { siteAccountMessages as accountMessages } from '../../src/modules/accounts/site/messages'
import { catalogueMessages } from '../../src/modules/decks/catalogue-messages'
import { previewNotePath } from '../../src/modules/decks/domain/serving'
import { deckMessages } from '../../src/modules/decks/messages'
import { SUGGEST_FIX_SEED } from '../support/suggest-fix-seed'
import { isCardScriptRefusal } from '../support/card-preview-console'
import { accessibilityViolations, guardEveryPage, pageErrors, pageOverflow } from './site-support'

guardEveryPage()

const { author, linked, unlinked } = SUGGEST_FIX_SEED
const t = catalogueMessages.fr
const space = deckMessages.fr.github
const suffix = () => randomBytes(3).toString('hex')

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
async function signIn(page: Page, email: string) {
  const s = accountMessages.fr.signIn
  await page.goto('/fr/compte/connexion')
  await page.waitForLoadState('networkidle')
  await page.getByLabel(s.email).fill(email)
  await page.getByRole('button', { name: s.submit }).click()
  await expect(page.getByRole('main').getByRole('status')).toHaveText(s.sent)
  await page.goto(lastSignInLink(email))
  await expect(page).toHaveURL(/\/fr\/compte$/)
}

/** The issues the fake GitHub holds (the development server writes them, src/modules/decks/adapters/github/fake.ts). */
function fakeIssues(): { link: { owner: string; name: string }; issue: { body: string } }[] {
  const file = process.env['ENGRAMI_FAKE_GITHUB_FILE']
  if (!file) throw new Error('ENGRAMI_FAKE_GITHUB_FILE absent : lancer la suite avec pnpm test')
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as ReturnType<typeof fakeIssues>
  } catch {
    return []
  }
}

// Retry-safe: the issues start empty each time (the deck's link, in the database, may already exist).
test.beforeEach(() => {
  const file = process.env['ENGRAMI_FAKE_GITHUB_FILE']
  if (!file) throw new Error('ENGRAMI_FAKE_GITHUB_FILE absent : lancer la suite avec pnpm test')
  writeFileSync(file, '[]')
})

test('corrections : l’auteur relie son deck, un apprenant trouve une note et envoie sa correction', async ({
  page,
  browser,
}) => {
  const errors = pageErrors(page, { ignore: isCardScriptRefusal })
  const deckPath = `/fr/d/${author.handle}/${linked.deckId}?edition=fr`

  // Not linked yet (on a retry it already is): the deck takes no suggestions, and shows no button.
  await page.goto(deckPath)
  await page.waitForLoadState('networkidle')
  const alreadyLinked = (await page.getByRole('link', { name: t.deck.suggestFix }).count()) > 0
  expect(fakeIssues()).toEqual([])

  await signIn(page, author.email)
  if (!alreadyLinked) {
    await page.goto(`/fr/compte/decks/${linked.deckId}`)
    await page.waitForLoadState('networkidle')
    // On a retry the link may exist already, with suggestions still off.
    if ((await page.getByRole('button', { name: space.start }).count()) > 0) {
      // The author installs the App (the fake GitHub sends them straight back with a code).
      await page.getByRole('button', { name: space.start }).click()
      await expect(page).toHaveURL(new RegExp(`/fr/compte/decks/${linked.deckId}\\?github=linked$`))
      await expect(page.getByText(space.notices.linked)).toBeVisible()
      await expect(page.getByTestId('github-repository')).toHaveText('demo-author/demo-deck')
      // A new link publishes from GitHub and takes no suggestions until the author says so.
      await expect(page.getByRole('switch', { name: space.publishing })).toBeChecked()
      await expect(page.getByTestId('github-publish-snippet')).toContainText('id-token: write')
      expect(await accessibilityViolations(page)).toEqual([])
    }
    const suggestions = page.getByRole('checkbox', { name: space.suggestions })
    await expect(suggestions).not.toBeChecked()
    await page.goto(deckPath)
    await page.waitForLoadState('networkidle')
    // Linked, suggestions off: still no button on the deck page.
    await expect(page.getByRole('link', { name: t.deck.suggestFix })).toHaveCount(0)
    await page.goto(`/fr/compte/decks/${linked.deckId}`)
    await page.waitForLoadState('networkidle')
    await page.getByRole('checkbox', { name: space.suggestions }).check()
    await expect(page.getByRole('checkbox', { name: space.suggestions })).toBeChecked()
    expect(await accessibilityViolations(page)).toEqual([])
    const size = page.viewportSize()
    await page.setViewportSize({ width: 390, height: 844 })
    expect(await pageOverflow(page), page.url()).toBeLessThanOrEqual(0)
    if (size) await page.setViewportSize(size)
  }

  // The other deck of the author stays unlinked: no button, and its suggestion page says so.
  await page.goto(`/fr/d/${author.handle}/${unlinked.deckId}?edition=fr`)
  await expect(page.getByRole('heading', { level: 1, name: unlinked.name })).toBeVisible()
  await expect(page.getByRole('link', { name: t.deck.suggestFix })).toHaveCount(0)
  await page.goto(`/fr/d/${author.handle}/${unlinked.deckId}/corriger?edition=fr`)
  await expect(
    page.getByRole('heading', { level: 1, name: t.suggestFix.unavailableTitle }),
  ).toBeVisible()

  // A learner (another account) finds the note by searching.
  const learnerContext = await browser.newContext({ locale: 'fr-FR' })
  try {
    const learner = await learnerContext.newPage()
    const learnerErrors = pageErrors(learner, { ignore: isCardScriptRefusal })
    await signIn(learner, `learner-${suffix()}@example.test`)
    await learner.goto(deckPath)
    await learner.waitForLoadState('networkidle')
    await learner.getByRole('link', { name: t.deck.suggestFix }).click()
    await expect(learner).toHaveURL(new RegExp(`/corriger\\?edition=fr$`))
    await learner.waitForLoadState('networkidle')
    await learner.getByLabel(t.suggestFix.search).fill('capitale')
    const hit = learner
      .getByRole('list', { name: t.suggestFix.resultsList })
      .getByRole('link', { name: linked.front })
    await hit.click()
    // The guid holds a `/`: the address carries it encoded, and the note's preview opens.
    await expect(learner).toHaveURL(new RegExp(`note=${encodeURIComponent(linked.guid)}`))
    await learner.waitForLoadState('networkidle')
    await expect(learner.getByRole('heading', { level: 1, name: t.suggestFix.title })).toBeVisible()
    const preview = await learner.request.get(
      previewNotePath(author.handle, linked.deckId, 'fr', linked.guid, 'front', 'fr'),
    )
    expect(preview.status()).toBe(200)
    expect(await preview.text()).toContain(linked.front)
    await expect(learner.locator('iframe').first()).toHaveAttribute(
      'src',
      new RegExp(`/note/${encodeURIComponent(linked.guid)}/front`),
    )

    // Edits the text and sends.
    await learner.getByLabel(t.suggestFix.field).selectOption('Back')
    await learner.getByLabel(t.suggestFix.text).fill('Paris, capitale de la France')
    await learner.getByLabel(t.suggestFix.why).fill('Une seule lettre s.')
    expect(await accessibilityViolations(learner)).toEqual([])
    const size = learner.viewportSize()
    await learner.setViewportSize({ width: 390, height: 844 })
    expect(await pageOverflow(learner), learner.url()).toBeLessThanOrEqual(0)
    if (size) await learner.setViewportSize(size)
    await learner.getByRole('button', { name: t.suggestFix.submit }).click()
    await expect(learner.getByRole('status').filter({ hasText: t.suggestFix.thanks })).toBeVisible()
    await expect(
      learner.getByRole('link', { name: new RegExp(t.suggestFix.issueLink) }),
    ).toHaveAttribute('href', 'https://github.com/demo-author/demo-deck/issues/1')
    expect(learnerErrors).toEqual([])
  } finally {
    await learnerContext.close()
  }

  // The fake GitHub holds one issue, on the linked repository, with the proposed text.
  const issues = fakeIssues()
  expect(issues).toHaveLength(1)
  expect(issues[0]?.link).toMatchObject({ owner: 'demo-author', name: 'demo-deck' })
  expect(issues[0]?.issue.body).toContain('Paris, capitale de la France')
  expect(issues[0]?.issue.body).toContain(linked.guid)
  expect(errors).toEqual([])
})
