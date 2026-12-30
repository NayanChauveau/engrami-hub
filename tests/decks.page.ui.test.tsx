import './support/dom'
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react/pure'
import type { DeckPageResult, PublicEdition } from '../src/modules/decks/application/catalogue'
import { catalogueMessages } from '../src/modules/decks/catalogue-messages'
import type { RatingsProps } from '../src/modules/decks/ui/RatingsSection'
import { ADDON_URL, DeckView, issuesURL, websiteURL } from '../src/modules/decks/ui/DeckView'
import type { Provenance } from '../src/modules/decks/domain/trusted-publishing'

// The deck page's markup, drawn from a use case result (DeckView): the server page only reads the
// request and the database (tests/decks.catalogue.http.ts, tests/e2e/decks-catalogue.spec.ts).

afterEach(() => {
  cleanup()
})

type Found = Extract<DeckPageResult, { kind: 'found' }>
const NOW = new Date('2026-11-26T12:00:00Z')
const t = catalogueMessages.fr.deck
/** No Anki connected yet (the « Suivre » steps' check). */
const notYet = async () => ({ ok: true as const, connected: false })

const edition = (over: Partial<PublicEdition> = {}): PublicEdition => ({
  code: 'fr',
  name: 'Verbes irréguliers',
  description: 'Les verbes **irréguliers**.',
  icon: '📘',
  languages: ['fr'],
  license: 'CC-BY-4.0',
  homepage: 'https://github.com/alice/verbes',
  notes: 1240,
  version: 'v2',
  receivedAt: new Date('2026-11-24T12:00:00Z'),
  source: null,
  versions: [
    { version: 'v2', receivedAt: new Date('2026-11-24T12:00:00Z'), notes: 1240, source: null },
    { version: 'v1', receivedAt: new Date('2026-11-10T12:00:00Z'), notes: 1228, source: null },
  ],
  previews: 5,
  ...over,
})

function found(shown: Partial<PublicEdition> = {}, over: Partial<Found> = {}): Found {
  const fr = edition(shown)
  const en = edition({ code: 'en', name: 'Irregular verbs', languages: ['en'], icon: '📗' })
  return {
    kind: 'found',
    id: 1,
    handle: 'alice',
    deckId: 'verbes',
    status: 'approved',
    authorDeleted: false,
    icon: '📘',
    followers: 0,
    editions: [en, fr],
    edition: fr,
    address: (code) => `https://hub.test/d/alice/verbes/${code}/`,
    preview: (index, side) => `/preview/alice/verbes/${fr.code}/${index}/${side}?locale=fr`,
    scripts: [],
    ...over,
  }
}

void test('deck header: icon, name, author, licence and relative update', () => {
  render(<DeckView locale="fr" page={found()} now={NOW} />)
  const heading = screen.getByRole('heading', { level: 1, name: 'Verbes irréguliers' })
  const header = heading.closest('header')
  assert.ok(header, 'the deck header')
  assert.ok(within(header).getByText('📘'), 'the deck icon')
  const text = header.textContent.replace(/\s/g, ' ')
  for (const part of ['par alice', 'CC-BY-4.0', 'mis à jour il y a 2 j'])
    assert.ok(text.includes(part), `${part} in « ${text} »`)
  assert.ok(!text.includes('compte supprimé'), 'a live author is not marked')
  // Breadcrumb back to the catalogue.
  const crumbs = screen.getByRole('navigation', { name: t.breadcrumb })
  assert.equal(
    within(crumbs).getByRole('link', { name: t.catalogueCrumb }).getAttribute('href'),
    '/fr/decks',
  )
})

/** The text a screen reader reads: what is not `aria-hidden`, whitespace collapsed. */
function accessibleText(node: Node): string {
  const read = (current: Node): string => {
    if (current instanceof Element && current.getAttribute('aria-hidden') === 'true') return ''
    if (current.nodeType === 3) return current.textContent ?? ''
    return [...current.childNodes].map(read).join('')
  }
  return read(node).replace(/\s+/g, ' ').trim()
}

void test('deck header: the follower count after the update, none at 0', () => {
  render(<DeckView locale="fr" page={found({}, { followers: 1 })} now={NOW} />)
  const heading = screen.getByRole('heading', { level: 1, name: 'Verbes irréguliers' })
  const header = heading.closest('header')
  assert.ok(header, 'the deck header')
  // Sighted: the count is its own text. Assistive technology: the separator is skipped, a comma
  // keeps the count apart from the date.
  assert.ok(within(header).getByText('1 suivi'))
  const heard = accessibleText(header)
  assert.ok(/mis à jour il y a 2 j, ?1 suivi$/.test(heard), `« ${heard} »`)
  cleanup()
  render(<DeckView locale="fr" page={found({}, { followers: 0 })} now={NOW} />)
  const none = screen
    .getByRole('heading', { level: 1, name: 'Verbes irréguliers' })
    .closest('header')
  assert.ok(none, 'the deck header')
  assert.ok(!none.textContent.includes('suivi'))
})

void test('deck header: a deleted author’s handle is marked « (compte supprimé) », in English too', () => {
  const { rerender } = render(
    <DeckView locale="fr" page={found({}, { authorDeleted: true })} now={NOW} />,
  )
  const headerText = () =>
    screen.getByRole('heading', { level: 1 }).closest('header')?.textContent.replace(/\s/g, ' ')
  assert.ok(headerText()?.includes('par alice (compte supprimé)'), headerText())
  rerender(<DeckView locale="en" page={found({}, { authorDeleted: true })} now={NOW} />)
  assert.ok(headerText()?.includes('by alice (account deleted)'), headerText())
})

void test('follow block: a tab per edition, the address to copy, how to add it, the add-on', () => {
  render(<DeckView locale="fr" page={found()} now={NOW} />)
  const follow = screen.getByRole('region', { name: t.followTitle })
  const tabs = within(follow).getByRole('navigation', { name: t.editionsTitle })
  const links = within(tabs).getAllByRole('link')
  assert.deepEqual(
    links.map((link) => [link.textContent, link.getAttribute('href')]),
    [
      ['English', '/fr/d/alice/verbes?edition=en'],
      ['Français', '/fr/d/alice/verbes?edition=fr'],
    ],
  )
  assert.equal(
    within(tabs).getByRole('link', { name: 'Français' }).getAttribute('aria-current'),
    'page',
  )
  assert.equal(
    within(tabs).getByRole('link', { name: 'English' }).getAttribute('aria-current'),
    null,
  )
  // The shown edition's address only, with its Copy button.
  assert.equal(
    within(follow).getByTestId('address-fr').textContent,
    'https://hub.test/d/alice/verbes/fr/',
  )
  assert.equal(within(follow).queryByTestId('address-en'), null)
  // Its label names the edition by its language, never by its code.
  assert.ok(within(follow).getByText('Adresse de l’édition (français)'))
  assert.equal(within(follow).queryByText(/édition fr\b/), null)
  assert.ok(within(follow).getByRole('button', { name: t.copy }))
  assert.ok(within(follow).getByText(t.followHow))
  const install = within(follow).getByRole('link', { name: new RegExp(t.installAddon) })
  assert.equal(install.getAttribute('href'), ADDON_URL)
  assert.equal(install.getAttribute('data-umami-event'), 'extension-ouverte')
  assert.equal(ADDON_URL, 'https://ankiweb.net/shared/info/33416300')
})

const SHA = 'abc1234def5678abc1234def5678abc1234def56'
const provenance = (over: Partial<Provenance> = {}): Provenance => ({
  repositoryId: 5_000_000_002,
  repository: 'octo-author/verbs-deck',
  private: false,
  sha: SHA,
  ref: 'refs/heads/main',
  workflowRef: 'octo-author/verbs-deck/.github/workflows/deck.yml@refs/heads/main',
  runUrl: 'https://github.com/octo-author/verbs-deck/actions/runs/1/attempts/1',
  ...over,
})
const REL = 'nofollow ugc noopener noreferrer'

void test('facts: notes, languages, licence', () => {
  render(<DeckView locale="fr" page={found()} now={NOW} />)
  const text = screen.getByRole('region', { name: t.facts }).textContent.replace(/\s/g, ' ')
  for (const part of ['Notes', '1 240', 'Langues', 'français', 'Licence', 'CC-BY-4.0'])
    assert.ok(text.includes(part), `${part} in « ${text} »`)
})

void test('a verified latest version shows Verified source, owner/name and commit abc1234 with their links', () => {
  const { rerender } = render(
    <DeckView locale="fr" page={found({ source: provenance(), homepage: null })} now={NOW} />,
  )
  const facts = () => screen.getByRole('region', { name: t.facts })
  assert.ok(within(facts()).getByText(t.verifiedSource))
  // The check mark is drawn, not read: « Source vérifiée » says it.
  assert.ok(facts().querySelector('[aria-hidden="true"]')?.textContent.includes('✓'))
  const repository = within(facts()).getByRole('link', { name: /octo-author\/verbs-deck/ })
  assert.equal(repository.getAttribute('href'), 'https://github.com/octo-author/verbs-deck')
  assert.equal(repository.getAttribute('rel'), REL)
  const commit = within(facts()).getByRole('link', { name: /commit abc1234/ })
  assert.equal(
    commit.getAttribute('href'),
    `https://github.com/octo-author/verbs-deck/commit/${SHA}`,
  )
  assert.ok(!facts().textContent.includes(SHA), 'the short commit only')
  // « Signaler une erreur » comes from the verified repository.
  const issues = within(facts()).getByRole('link', { name: new RegExp(t.reportError) })
  assert.equal(issues.getAttribute('href'), 'https://github.com/octo-author/verbs-deck/issues')
  assert.equal(issues.getAttribute('rel'), REL)
  // In English too.
  rerender(
    <DeckView locale="en" page={found({ source: provenance(), homepage: null })} now={NOW} />,
  )
  const en = catalogueMessages.en.deck
  const english = screen.getByRole('region', { name: en.facts })
  assert.ok(within(english).getByText(en.verifiedSource))
  assert.equal(en.verifiedSource, 'Verified source')
  assert.ok(within(english).getByRole('link', { name: /commit abc1234/ }))
  assert.ok(within(english).getByRole('link', { name: new RegExp(en.reportError) }))
})

void test('a private verified source shows private repository and no links', () => {
  render(
    <DeckView
      locale="fr"
      page={found({ source: provenance({ private: true }), homepage: null })}
      now={NOW}
    />,
  )
  const facts = screen.getByRole('region', { name: t.facts })
  assert.ok(within(facts).getByText(t.verifiedSource))
  assert.ok(within(facts).getByText(t.privateRepository))
  assert.equal(within(facts).queryAllByRole('link').length, 0)
  // Neither the repository's name nor its commit leaves the hub.
  assert.ok(!document.body.innerHTML.includes('octo-author'))
  assert.ok(!document.body.innerHTML.includes('abc1234'))
  assert.equal(catalogueMessages.en.deck.privateRepository, 'private repository')
})

void test('an unverified deck shows its https homepage as Deck website with rel nofollow ugc, never Source, and no Issues link', () => {
  const { rerender } = render(
    <DeckView locale="fr" page={found({ homepage: 'https://example.test/verbes' })} now={NOW} />,
  )
  const facts = () => screen.getByRole('region', { name: t.facts })
  assert.ok(within(facts()).getByText(t.website))
  assert.equal(catalogueMessages.en.deck.website, 'Deck website')
  const website = within(facts()).getByRole('link', { name: /example\.test/ })
  assert.equal(website.getAttribute('href'), 'https://example.test/verbes')
  const rel = website.getAttribute('rel')?.split(' ') ?? []
  assert.ok(rel.includes('nofollow') && rel.includes('ugc'), String(rel))
  assert.ok(!facts().textContent.includes('Source'), facts().textContent)
  assert.equal(
    within(facts()).queryAllByRole('link', { name: new RegExp(t.reportError) }).length,
    0,
  )
  for (const homepage of [
    'http://example.test/verbes',
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    'https//nope',
    null,
  ]) {
    rerender(<DeckView locale="fr" page={found({ homepage })} now={NOW} />)
    assert.ok(!facts().textContent.includes(t.website), String(homepage))
    assert.equal(within(facts()).queryAllByRole('link').length, 0, String(homepage))
    if (homepage) assert.ok(!document.body.innerHTML.includes(homepage.slice(0, 12)), homepage)
  }
  assert.equal(websiteURL('https://example.test/verbes')?.href, 'https://example.test/verbes')
  assert.equal(websiteURL('http://example.test/verbes'), null)
  assert.equal(websiteURL(null), null)
})

void test('a github.com homepage on an unverified deck gives no Issues link', () => {
  // The default fixture's homepage is `https://github.com/alice/verbes`, without a source.
  render(<DeckView locale="fr" page={found()} now={NOW} />)
  const facts = screen.getByRole('region', { name: t.facts })
  assert.ok(within(facts).getByText(t.website))
  assert.ok(within(facts).getByRole('link', { name: /github\.com/ }))
  assert.equal(within(facts).queryAllByRole('link', { name: new RegExp(t.reportError) }).length, 0)
  assert.ok(!document.body.innerHTML.includes('/issues'))
  assert.equal(issuesURL(null), null)
  assert.equal(issuesURL(provenance({ private: true })), null)
  assert.equal(issuesURL(provenance()), 'https://github.com/octo-author/verbs-deck/issues')
})

void test('the version history marks verified versions with their short commit', () => {
  const other = 'fedcba9876543210fedcba9876543210fedcba98'
  render(
    <DeckView
      locale="fr"
      page={found({
        source: provenance(),
        versions: [
          {
            version: 'v3',
            receivedAt: new Date('2026-11-24T12:00:00Z'),
            notes: 1240,
            source: provenance(),
          },
          {
            version: 'v2',
            receivedAt: new Date('2026-11-20T12:00:00Z'),
            notes: 1230,
            source: provenance({ private: true, sha: other }),
          },
          {
            version: 'v1',
            receivedAt: new Date('2026-11-10T12:00:00Z'),
            notes: 1228,
            source: null,
          },
        ],
      })}
      now={NOW}
    />,
  )
  const history = screen.getByRole('region', { name: t.historyTitle })
  const rows = within(history).getAllByRole('row').slice(1)
  assert.equal(rows.length, 3)
  const [v3, v2, v1] = rows as [HTMLElement, HTMLElement, HTMLElement]
  // A public verified version: the check mark (read as « Source vérifiée ») and its commit.
  const commit = within(v3).getByRole('link', { name: /abc1234/ })
  assert.equal(
    commit.getAttribute('href'),
    `https://github.com/octo-author/verbs-deck/commit/${SHA}`,
  )
  assert.ok(v3.textContent.includes('✓'))
  assert.ok(within(v3).getByText(t.verifiedSource))
  // A private verified version: the check mark, « dépôt privé », no link and no commit.
  assert.ok(v2.textContent.includes('✓'))
  assert.ok(within(v2).getByText(t.privateRepository))
  assert.equal(within(v2).queryAllByRole('link').length, 0)
  assert.ok(!v2.textContent.includes('fedcba9'))
  // An unverified version: nothing more.
  assert.ok(!v1.textContent.includes('✓'))
  assert.equal(within(v1).queryAllByRole('link').length, 0)
  assert.equal(within(v1).queryByText(t.verifiedSource), null)
})

void test('the follow block comes right after the deck header, before the preview', () => {
  render(<DeckView locale="fr" page={found()} now={NOW} />)
  const header = screen.getByRole('heading', { level: 1 }).closest('header')
  const follow = screen.getByRole('region', { name: t.followTitle })
  const preview = screen.getByRole('region', { name: t.previewTitle })
  assert.ok(header && header.compareDocumentPosition(follow) & Node.DOCUMENT_POSITION_FOLLOWING)
  assert.ok(follow.compareDocumentPosition(preview) & Node.DOCUMENT_POSITION_FOLLOWING)
  // Nothing but the follow block between the header and it (the facts come after it).
  const order = [...document.querySelectorAll('header, section[aria-labelledby]')].map(
    (element) => element.tagName,
  )
  assert.equal(order[0], 'HEADER')
  assert.equal(
    document.querySelectorAll('section[aria-labelledby]')[0],
    follow,
    'the first section is the follow block',
  )
})

void test('preview carousel: the script notice under a note whose card uses a script', () => {
  render(
    <DeckView
      locale="fr"
      page={found({}, { scripts: [true, false, false, false, false] })}
      now={NOW}
    />,
  )
  const preview = screen.getByRole('region', { name: t.previewTitle })
  assert.ok(within(preview).getByText(t.scriptNotice))
  fireEvent.click(within(preview).getByRole('button', { name: t.nextNote }))
  assert.equal(within(preview).queryByText(t.scriptNotice), null)
})

void test('script notice: the copy', () => {
  assert.equal(
    catalogueMessages.fr.deck.scriptNotice,
    'Cette carte utilise un script : elle s’affiche entièrement dans Anki.',
  )
  assert.equal(
    catalogueMessages.en.deck.scriptNotice,
    'This card uses a script: it shows fully in Anki.',
  )
})

void test('preview carousel: one note at a time, front and back, previous and next', () => {
  render(<DeckView locale="fr" page={found()} now={NOW} />)
  const preview = screen.getByRole('region', { name: t.previewTitle })
  const frames = () =>
    [...preview.querySelectorAll('iframe')].map((frame) => ({
      src: frame.getAttribute('src'),
      sandbox: frame.getAttribute('sandbox'),
      title: frame.getAttribute('title'),
    }))
  assert.deepEqual(frames(), [
    {
      src: '/preview/alice/verbes/fr/0/front?locale=fr',
      sandbox: 'allow-scripts',
      title: 'Note 1, recto',
    },
    {
      src: '/preview/alice/verbes/fr/0/back?locale=fr',
      sandbox: 'allow-scripts',
      title: 'Note 1, verso',
    },
  ])
  const status = within(preview).getByRole('status')
  assert.equal(status.textContent, 'Note 1 sur 5')
  fireEvent.click(within(preview).getByRole('button', { name: t.nextNote }))
  assert.equal(status.textContent, 'Note 2 sur 5')
  assert.deepEqual(
    frames().map((frame) => frame.src),
    ['/preview/alice/verbes/fr/1/front?locale=fr', '/preview/alice/verbes/fr/1/back?locale=fr'],
  )
  for (const frame of frames()) assert.equal(frame.sandbox, 'allow-scripts')
  // The fallback until a frame posts its height: tall enough for a back side, the same on both
  // sides (`h-96`), never the former 14 rem (`h-56`).
  const heights = [...preview.querySelectorAll('iframe')].map((frame) =>
    [...frame.classList].filter((name) => /^(sm:)?h-/.test(name)).join(' '),
  )
  assert.equal(heights[0], heights[1], 'front and back frames share one height')
  assert.ok(
    heights[0] && !heights[0].split(' ').includes('h-56'),
    `taller than h-56: ${heights[0]}`,
  )
  assert.equal(heights[0], 'h-96')
  // Previous from the first note goes round to the last one.
  fireEvent.click(within(preview).getByRole('button', { name: t.previousNote }))
  fireEvent.click(within(preview).getByRole('button', { name: t.previousNote }))
  assert.equal(status.textContent, 'Note 5 sur 5')
  assert.equal(frames()[0]?.src, '/preview/alice/verbes/fr/4/front?locale=fr')
  fireEvent.click(within(preview).getByRole('button', { name: t.nextNote }))
  assert.equal(status.textContent, 'Note 1 sur 5')
})

const send = (source: Window | null, data: unknown) => {
  fireEvent(window, new window.MessageEvent('message', { data, source }))
}
const HEIGHT = 'engrami-preview-height'

void test('preview carousel: a frame takes the height its own document posts, clamped', () => {
  render(<DeckView locale="fr" page={found()} now={NOW} />)
  const preview = screen.getByRole('region', { name: t.previewTitle })
  const [front, back] = [...preview.querySelectorAll('iframe')]
  assert.ok(front?.contentWindow && back?.contentWindow, 'jsdom gives frames a contentWindow')
  send(front.contentWindow, { type: HEIGHT, height: 500 })
  assert.equal(front.style.height, '500px')
  assert.equal(back.style.height, '')
  send(front.contentWindow, { type: HEIGHT, height: 5000 })
  assert.equal(front.style.height, '1200px')
})

void test('preview carousel: messages from elsewhere or stale frames are ignored', () => {
  render(<DeckView locale="fr" page={found()} now={NOW} />)
  const preview = screen.getByRole('region', { name: t.previewTitle })
  const front = preview.querySelector('iframe')
  assert.ok(front?.contentWindow)
  send(window, { type: HEIGHT, height: 500 })
  send(front.contentWindow, { type: HEIGHT, height: '900' })
  assert.equal(front.style.height, '')
  const old = front.contentWindow
  fireEvent.click(within(preview).getByRole('button', { name: t.nextNote }))
  send(old, { type: HEIGHT, height: 700 })
  const next = preview.querySelector('iframe')
  assert.ok(next)
  assert.equal(next.style.height, '')
  assert.ok(next.classList.contains('h-96'))
})

void test('preview: a single note has no carousel buttons; none says so', () => {
  const { rerender } = render(<DeckView locale="fr" page={found({ previews: 1 })} now={NOW} />)
  const preview = () => screen.getByRole('region', { name: t.previewTitle })
  assert.equal(preview().querySelectorAll('iframe').length, 2)
  assert.equal(within(preview()).queryAllByRole('button').length, 0)
  rerender(<DeckView locale="fr" page={found({ previews: 0 })} now={NOW} />)
  assert.equal(preview().querySelectorAll('iframe').length, 0)
  assert.ok(within(preview()).getByText(t.noPreview))
})

void test('description, version history and the pending note', () => {
  render(<DeckView locale="fr" page={found({}, { status: 'pending' })} now={NOW} />)
  assert.ok(screen.getByRole('note').textContent.includes(t.pending))
  const description = screen.getByRole('region', { name: t.description })
  assert.equal(within(description).getByText('irréguliers').tagName, 'STRONG')
  const history = screen.getByRole('region', { name: t.historyTitle })
  const rows = within(history).getAllByRole('row').slice(1)
  assert.deepEqual(
    rows.map((row) => within(row).getAllByRole('cell')[1]?.textContent),
    ['v2', 'v1'],
  )
})

void test('English: texts in English, the English edition tab named in English', () => {
  const en = catalogueMessages.en.deck
  const page = found()
  render(
    <DeckView
      locale="en"
      page={{ ...page, edition: page.editions[0] ?? page.edition }}
      now={NOW}
    />,
  )
  assert.ok(screen.getByRole('heading', { level: 1, name: 'Irregular verbs' }))
  const follow = screen.getByRole('region', { name: en.followTitle })
  assert.ok(within(follow).getByText(en.followHow))
  assert.ok(screen.getByRole('region', { name: en.facts }))
  const header = screen.getByRole('heading', { level: 1 }).closest('header')
  assert.ok(header?.textContent.includes('updated 2 days ago'))
  assert.ok(
    screen.getByRole('region', { name: en.previewTitle }).textContent.includes('Note 1 of 5'),
  )
})

void test('follow button: signed out, a sign-in link back to this edition; the address stays', () => {
  render(
    <DeckView
      locale="fr"
      page={found()}
      now={NOW}
      follow={{
        kind: 'signed_out',
        signInHref: '/fr/compte/connexion?retour=%2Ffr%2Fd%2Falice%2Fverbes%3Fedition%3Dfr',
      }}
    />,
  )
  const follow = screen.getByRole('region', { name: t.followTitle })
  const link = within(follow).getByRole('link', { name: t.followSignIn })
  assert.equal(
    new URL(link.getAttribute('href') ?? '', 'https://hub.test').searchParams.get('retour'),
    '/fr/d/alice/verbes?edition=fr',
  )
  assert.equal(within(follow).queryByRole('button', { name: t.follow }), null)
  // The three steps say what comes next, instead of « Il s’installe tout seul… ».
  assert.ok(within(follow).getByText(t.steps.intro))
  assert.equal(within(follow).queryByText(/Il s’installe tout seul/), null)
  assert.equal(t.connectAnki, 'Comment connecter Anki ?')
  assert.equal(
    within(follow).getByRole('link', { name: t.connectAnki }).getAttribute('href'),
    '/fr/guide/utiliser-engrami#connecter-anki-a-votre-compte',
  )
  assert.ok(screen.getByTestId('address-fr'), 'the address to copy, for everyone')
})

void test('follow box: « Suivre » is the one main action; the address waits under « Ou ajouter à la main »', () => {
  render(
    <DeckView
      locale="fr"
      page={found()}
      now={NOW}
      follow={{ kind: 'signed_out', signInHref: '/fr/compte/connexion' }}
    />,
  )
  const follow = screen.getByRole('region', { name: t.followTitle })
  // One main action above the fold: the sign-in-to-follow link.
  assert.ok(within(follow).getByRole('link', { name: t.followSignIn }))
  const details = within(follow).getByTestId('address-fr').closest('details')
  assert.ok(details, 'the address sits in a disclosure')
  assert.equal(details.open, false, 'closed until asked')
  assert.equal(details.querySelector('summary')?.textContent, 'Ou ajouter à la main')
  // The manual steps, Copy and the add-on install all go with it.
  assert.ok(details.contains(within(follow).getByText(t.followHow)))
  assert.ok(details.contains(within(follow).getByRole('button', { name: t.copy })))
  assert.ok(details.contains(within(follow).getByRole('link', { name: /Installer l’extension/ })))
  assert.ok(!details.contains(within(follow).getByRole('link', { name: t.followSignIn })))
})

void test('follow button: follows, then « Suivi » and unfollows, for the edition shown', async () => {
  const calls: string[] = []
  render(
    <DeckView
      locale="fr"
      page={found()}
      now={NOW}
      follow={{
        kind: 'signed_in',
        following: false,
        hasDevice: true,
        ankiConnected: notYet,
        follow: async (address) => {
          calls.push(`follow ${address}`)
          return { ok: true }
        },
        unfollow: async (address) => {
          calls.push(`unfollow ${address}`)
          return { ok: true }
        },
      }}
    />,
  )
  const follow = screen.getByRole('region', { name: t.followTitle })
  fireEvent.click(within(follow).getByRole('button', { name: t.follow }))
  const unfollow = await within(follow).findByRole('button', { name: t.unfollow })
  assert.ok(within(follow).getByText(t.following))
  fireEvent.click(unfollow)
  await within(follow).findByRole('button', { name: t.follow })
  assert.deepEqual(calls, [
    'follow https://hub.test/d/alice/verbes/fr/',
    'unfollow https://hub.test/d/alice/verbes/fr/',
  ])
  assert.ok(screen.getByTestId('address-fr'))
})

void test('follow button: already followed; a refused action says why, in English too', async () => {
  render(
    <DeckView
      locale="en"
      page={found()}
      now={NOW}
      follow={{
        kind: 'signed_in',
        following: true,
        hasDevice: true,
        ankiConnected: notYet,
        follow: async () => ({ ok: true }),
        unfollow: async () => ({ ok: false, error: 'signed_out' }),
      }}
    />,
  )
  const en = catalogueMessages.en.deck
  assert.ok(screen.getByText(en.following))
  fireEvent.click(screen.getByRole('button', { name: en.unfollow }))
  const alert = await screen.findByRole('alert')
  assert.match(alert.textContent, /session/i)
  assert.ok(await screen.findByRole('button', { name: en.unfollow }), 'still followed')
})

void test('follow button: optimistic, « Suivi » at once while the server answers, focus kept', async () => {
  let answer: (result: { ok: true } | { ok: false; error: 'unexpected' }) => void = () => undefined
  render(
    <DeckView
      locale="fr"
      page={found()}
      now={NOW}
      follow={{
        kind: 'signed_in',
        following: false,
        hasDevice: true,
        ankiConnected: notYet,
        follow: () =>
          new Promise((resolve) => {
            answer = resolve
          }),
        unfollow: async () => ({ ok: true }),
      }}
    />,
  )
  const follow = screen.getByRole('region', { name: t.followTitle })
  await act(async () => {
    fireEvent.click(within(follow).getByRole('button', { name: t.follow }))
  })
  // Not answered yet: the button already says « Suivi », and holds the focus.
  const unfollow = within(follow).getByRole('button', { name: t.unfollow })
  assert.ok(within(follow).getByText(t.following))
  assert.equal(document.activeElement, unfollow)
  await act(async () => {
    answer({ ok: true })
  })
  assert.ok(within(follow).getByRole('button', { name: t.unfollow }))
  assert.equal(within(follow).queryByRole('alert'), null)
})

void test('follow button: a refused follow goes back to « Suivre » and says why', async () => {
  let answer: (result: { ok: true } | { ok: false; error: 'unexpected' }) => void = () => undefined
  render(
    <DeckView
      locale="fr"
      page={found()}
      now={NOW}
      follow={{
        kind: 'signed_in',
        following: false,
        hasDevice: true,
        ankiConnected: notYet,
        follow: () =>
          new Promise((resolve) => {
            answer = resolve
          }),
        unfollow: async () => ({ ok: true }),
      }}
    />,
  )
  const follow = screen.getByRole('region', { name: t.followTitle })
  await act(async () => {
    fireEvent.click(within(follow).getByRole('button', { name: t.follow }))
  })
  assert.ok(within(follow).getByRole('button', { name: t.unfollow }))
  await act(async () => {
    answer({ ok: false, error: 'unexpected' })
  })
  const back = within(follow).getByRole('button', { name: t.follow })
  assert.equal(within(follow).queryByText(t.following), null)
  assert.ok(within(follow).getByRole('alert'))
  assert.equal(document.activeElement, back, 'the focus follows the button back')
})

void test('follow steps: signed out, the three steps ahead show under the sign-in link', () => {
  render(
    <DeckView
      locale="fr"
      page={found()}
      now={NOW}
      follow={{ kind: 'signed_out', signInHref: '/fr/compte/connexion?retour=x' }}
    />,
  )
  const follow = screen.getByRole('region', { name: t.followTitle })
  const steps = within(follow).getByRole('region', { name: t.steps.title })
  assert.ok(within(steps).getByText(t.steps.intro))
  assert.deepEqual(
    within(steps)
      .getAllByRole('listitem')
      .map((item) => item.querySelector('p')?.textContent),
    [t.steps.account, t.steps.addon, t.steps.connect],
  )
  assert.ok(within(steps).getByText(t.steps.accountHint))
  assert.equal(steps.querySelector('[data-done]'), null, 'nothing checked yet')
  assert.equal(within(steps).queryByTestId('addon-code'), null, 'the code comes after signing in')
  // The sign-in link, unchanged, comes first.
  const link = within(follow).getByRole('link', { name: t.followSignIn })
  assert.equal(link.getAttribute('href'), '/fr/compte/connexion?retour=x')
  assert.ok(link.compareDocumentPosition(steps) & Node.DOCUMENT_POSITION_FOLLOWING)
})

void test('follow steps: followed with no Anki, the two steps left, the add-on code to copy, waiting', async () => {
  render(
    <DeckView
      locale="fr"
      page={found()}
      now={NOW}
      follow={{
        kind: 'signed_in',
        following: false,
        hasDevice: false,
        ankiConnected: notYet,
        follow: async () => ({ ok: true }),
        unfollow: async () => ({ ok: true }),
      }}
    />,
  )
  const follow = screen.getByRole('region', { name: t.followTitle })
  assert.equal(within(follow).queryByRole('region', { name: t.steps.queuedTitle }), null)
  assert.ok(
    within(follow).getByText(t.followAuto, { exact: false }),
    'before following: the help line',
  )
  fireEvent.click(within(follow).getByRole('button', { name: t.follow }))
  await within(follow).findByRole('button', { name: t.unfollow })
  const steps = within(follow).getByRole('region', { name: t.steps.queuedTitle })
  const items = within(steps).getAllByRole('listitem')
  assert.deepEqual(
    items.map((item) => item.dataset['done'] ?? ''),
    ['true', '', ''],
    'only the account is checked',
  )
  const [account] = items
  assert.ok(account)
  assert.ok(within(account).getByText(`(${t.steps.doneStep})`, { exact: false }))
  assert.ok(within(steps).getByText(t.steps.accountDone))
  assert.equal(within(steps).getByTestId('addon-code').textContent, '33416300')
  assert.ok(within(steps).getByText(t.steps.addonHint))
  assert.equal(
    within(steps)
      .getByRole('link', { name: /Pas encore Anki/ })
      .getAttribute('href'),
    'https://apps.ankiweb.net/',
  )
  assert.ok(within(steps).getByText(t.steps.connectHint))
  assert.ok(within(steps).getByText(t.steps.waiting))
  // The guide stays one click away; the old « Aucun Anki n’est connecté » notice is gone.
  assert.equal(
    within(follow).getByRole('link', { name: t.connectAnki }).getAttribute('href'),
    '/fr/guide/utiliser-engrami#connecter-anki-a-votre-compte',
  )
  assert.equal(within(follow).queryByText(/Aucun Anki n’est connecté/), null)
  assert.equal(within(follow).queryByText(t.followAuto, { exact: false }), null)
})

void test('follow steps: the add-on code copies to the clipboard', async () => {
  const copied: string[] = []
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (text: string) => void copied.push(text) },
  })
  try {
    render(
      <DeckView
        locale="en"
        page={found()}
        now={NOW}
        follow={{
          kind: 'signed_in',
          following: true,
          hasDevice: false,
          ankiConnected: notYet,
          follow: async () => ({ ok: true }),
          unfollow: async () => ({ ok: true }),
        }}
      />,
    )
    const en = catalogueMessages.en.deck
    const steps = screen.getByRole('region', { name: en.steps.queuedTitle })
    const field = within(steps).getByTestId('addon-code').parentElement
    assert.ok(field)
    fireEvent.click(within(field).getByRole('button', { name: en.copy }))
    assert.ok(await within(steps).findByText(en.steps.codeCopied))
    assert.deepEqual(copied, ['33416300'])
  } finally {
    Reflect.deleteProperty(navigator, 'clipboard')
  }
})

void test('follow steps: once an Anki connects, all three are checked and the page says what comes next', async () => {
  const answers = [false, true]
  let asked = 0
  render(
    <DeckView
      locale="fr"
      page={found()}
      now={NOW}
      follow={{
        kind: 'signed_in',
        following: true,
        hasDevice: false,
        ankiConnected: async () => ({ ok: true, connected: answers[asked++] ?? true }),
        follow: async () => ({ ok: true }),
        unfollow: async () => ({ ok: true }),
      }}
    />,
  )
  const steps = screen.getByRole('region', { name: t.steps.queuedTitle })
  // Coming back to the tab (from Anki) asks at once; not connected yet the first time.
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  assert.equal(asked, 1)
  assert.ok(within(steps).getByText(t.steps.waiting))
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  assert.equal(asked, 2)
  assert.ok(within(steps).getByText(t.steps.done))
  assert.deepEqual(
    within(steps)
      .getAllByRole('listitem')
      .map((item) => item.dataset['done']),
    ['true', 'true', 'true'],
  )
  assert.equal(within(steps).queryByTestId('addon-code'), null)
  assert.equal(within(steps).queryByText(t.steps.waiting), null)
  // Connected: nothing more to ask.
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  assert.equal(asked, 2)
})

void test('follow steps: a refused check stops asking, the steps stay', async () => {
  let asked = 0
  render(
    <DeckView
      locale="fr"
      page={found()}
      now={NOW}
      follow={{
        kind: 'signed_in',
        following: true,
        hasDevice: false,
        ankiConnected: async () => {
          asked++
          return { ok: false, error: 'signed_out' }
        },
        follow: async () => ({ ok: true }),
        unfollow: async () => ({ ok: true }),
      }}
    />,
  )
  for (let i = 0; i < 3; i++)
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
  assert.equal(asked, 1)
  assert.ok(screen.getByRole('region', { name: t.steps.queuedTitle }))
})

void test('follow steps: an Anki already connected sees no steps, as before', () => {
  render(
    <DeckView
      locale="fr"
      page={found()}
      now={NOW}
      follow={{
        kind: 'signed_in',
        following: true,
        hasDevice: true,
        ankiConnected: notYet,
        follow: async () => ({ ok: true }),
        unfollow: async () => ({ ok: true }),
      }}
    />,
  )
  assert.equal(screen.queryByTestId('follow-steps'), null)
  assert.ok(screen.getByText(t.followAuto, { exact: false }))
})

void test('follow on arrival: back from signing in, the edition is followed without a click, and ?suivre=1 dropped', async () => {
  window.history.replaceState(null, '', '/fr/d/alice/verbes?edition=fr&suivre=1#deck-follow')
  const calls: string[] = []
  render(
    <DeckView
      locale="fr"
      page={found()}
      now={NOW}
      follow={{
        kind: 'signed_in',
        following: false,
        hasDevice: false,
        followOnArrival: true,
        ankiConnected: notYet,
        follow: async (address) => {
          calls.push(address)
          return { ok: true }
        },
        unfollow: async () => ({ ok: true }),
      }}
    />,
  )
  const follow = screen.getByRole('region', { name: t.followTitle })
  await within(follow).findByRole('button', { name: t.unfollow })
  await act(async () => undefined)
  assert.deepEqual(calls, ['https://hub.test/d/alice/verbes/fr/'])
  assert.notEqual(document.activeElement, within(follow).getByRole('button', { name: t.unfollow }))
  assert.ok(within(follow).getByRole('region', { name: t.steps.queuedTitle }))
  assert.equal(window.location.search, '?edition=fr')
  assert.equal(window.location.hash, '#deck-follow')
})

void test('follow on arrival: already followed, nothing is sent and ?suivre=1 is dropped', async () => {
  window.history.replaceState(null, '', '/fr/d/alice/verbes?edition=fr&suivre=1')
  let calls = 0
  render(
    <DeckView
      locale="fr"
      page={found()}
      now={NOW}
      follow={{
        kind: 'signed_in',
        following: true,
        hasDevice: true,
        followOnArrival: true,
        ankiConnected: notYet,
        follow: async () => {
          calls++
          return { ok: true }
        },
        unfollow: async () => ({ ok: true }),
      }}
    />,
  )
  // The arrival runs right after the first render (a timer).
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
  assert.equal(calls, 0)
  assert.equal(window.location.search, '?edition=fr')
})

void test('deck page: the history table names the edition by its language', () => {
  render(<DeckView locale="fr" page={found()} now={NOW} />)
  const caption = document.querySelector('caption')
  assert.equal(caption?.textContent, 'Versions reçues pour l’édition (français)')
})

void test('deck page: the « Avis » section comes after the description, absent without ratings', () => {
  const ratings: RatingsProps = {
    page: {
      subject: 1,
      summary: { average: 0, count: 0 },
      permission: 'signed_out',
      own: null,
      items: [],
      page: 1,
      pageCount: 1,
    },
    signInHref: '/fr/connexion',
    pageHref: '/fr/d/alice/verbes?edition=fr',
    actions: {
      save: () => Promise.resolve({ ok: true }),
      remove: () => Promise.resolve({ ok: true }),
      answer: () => Promise.resolve({ ok: true }),
      removeAnswer: () => Promise.resolve({ ok: true }),
      report: () => Promise.resolve({ ok: true }),
    },
    chooseHandle: () => Promise.resolve({ ok: true }),
  }
  const { container, rerender } = render(<DeckView locale="fr" page={found()} now={NOW} />)
  assert.equal(container.querySelector('#avis'), null)
  rerender(<DeckView locale="fr" page={found()} now={NOW} ratings={ratings} />)
  const ids = [...container.querySelectorAll('section[id]')].map((node) => node.id)
  assert.ok(ids.indexOf('avis') > ids.indexOf('deck-description'))
  assert.ok(ids.indexOf('avis') < ids.indexOf('deck-history'))
})

void test('« Suggérer une correction » appears under the carousel only when the page can take suggestions', () => {
  const href = '/fr/d/alice/verbes/corriger?edition=fr'
  const { container, rerender } = render(<DeckView locale="fr" page={found()} now={NOW} />)
  assert.equal(screen.queryByRole('link', { name: t.suggestFix }), null)
  rerender(<DeckView locale="fr" page={found()} now={NOW} suggest={{ href }} />)
  const link = screen.getByRole('link', { name: t.suggestFix })
  assert.equal(link.getAttribute('href'), href)
  assert.match(link.className, /\bh-11\b/)
  // Under the carousel's frames, inside the preview section.
  const section = container.querySelector('#deck-preview')
  assert.ok(section?.contains(link))
  const frame = section?.querySelector('iframe')
  assert.ok(frame && frame.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING)
})
