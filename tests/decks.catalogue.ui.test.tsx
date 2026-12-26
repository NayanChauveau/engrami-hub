import './support/dom'
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react/pure'
import type { CatalogueCard, CataloguePage } from '../src/modules/decks/application/catalogue'
import type { TagSlug } from '../src/modules/decks/domain/tags'
import { catalogueMessages } from '../src/modules/decks/catalogue-messages'
import { CatalogueView } from '../src/modules/decks/ui/CatalogueView'
import { CatalogueDeckCard } from '../src/modules/decks/ui/components/CatalogueDeckCard'
import { TagSearch } from '../src/modules/decks/ui/TagSearch'
import { DeckCard } from '../src/modules/decks/ui/components/DeckCard'
import { relativeTime } from '../src/modules/decks/ui/format'
import { present } from './support/present'

// The catalogue's markup, drawn from a use case result (CatalogueView): the server page only reads
// the request and the database (tests/decks.catalogue.http.ts, tests/e2e/decks-catalogue.spec.ts).

afterEach(() => {
  cleanup()
})

const NOW = new Date('2026-11-26T12:00:00Z')
const t = catalogueMessages.fr.catalogue

const card = (over: Partial<CatalogueCard> = {}): CatalogueCard => ({
  handle: 'alice',
  deckId: 'verbes',
  href: '/fr/d/alice/verbes',
  name: 'Verbes irréguliers',
  description: 'Les verbes **irréguliers**, été comme hiver.',
  icon: '📘',
  languages: ['fr'],
  editions: ['en', 'fr'],
  tags: [],
  notes: 80,
  rating: null,
  authorDeleted: false,
  followers: 0,
  updatedAt: new Date('2026-11-24T11:00:00Z'),
  ...over,
})

const page = (over: Partial<CataloguePage> = {}): CataloguePage => ({
  query: '',
  tags: [],
  tagLabels: [],
  language: '',
  license: null,
  size: null,
  sort: 'relevant',
  total: 1,
  capped: false,
  next: null,
  previous: null,
  languages: ['en', 'fr'],
  topTags: [],
  decks: [card()],
  ...over,
})

/** A link menu's choices (in a native disclosure, closed): text, address and whether chosen. */
const menuOf = (name: string) =>
  within(screen.getByRole('list', { name, hidden: true }))
    .getAllByRole('link', { hidden: true })
    .map((link) => [link.textContent, link.getAttribute('href'), link.getAttribute('aria-current')])

void test('relative time: « il y a 2 j » / « 2 days ago », minutes to years, now under a minute', () => {
  // Intl puts no-break spaces between the number and its unit: compared as plain spaces.
  const ago = (ms: number, locale: 'fr' | 'en' = 'fr') =>
    relativeTime(locale, new Date(NOW.getTime() - ms), NOW)?.replace(/\s/g, ' ') ?? null
  const minute = 60_000
  const day = 24 * 60 * minute
  assert.equal(ago(2 * day), 'il y a 2 j')
  assert.equal(ago(2 * day, 'en'), '2 days ago')
  assert.equal(ago(5 * minute), 'il y a 5 min')
  assert.equal(ago(3 * 60 * minute), 'il y a 3 h')
  assert.equal(ago(21 * day), 'il y a 3 sem.')
  assert.equal(ago(60 * day), 'il y a 2 mois')
  assert.equal(ago(60 * day, 'en'), '2 months ago')
  assert.equal(ago(400 * day), 'il y a 1 an')
  // Under a minute, or a clock slightly ahead: no number at all.
  assert.equal(ago(20_000), null)
  assert.equal(ago(-5 * minute), null)
})

void test('DeckCard: one link whose accessible name is the deck name, pills under it', () => {
  const { container } = render(
    <DeckCard
      href="/fr/d/alice/verbes"
      deckId="verbes"
      name="Verbes irréguliers"
      description="Les verbes irréguliers."
      icon="📘"
      languages={['fr', 'en']}
      pills={['80 notes', 'il y a 2 j']}
      meta="par alice"
    />,
  )
  const links = screen.getAllByRole('link')
  assert.equal(links.length, 1)
  const link = screen.getByRole('link', { name: 'Verbes irréguliers' })
  assert.equal(link.getAttribute('href'), '/fr/d/alice/verbes')
  // The rest of the card is its description for assistive technologies.
  const describedBy = link.getAttribute('aria-describedby') ?? ''
  const description = describedBy
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ')
  assert.match(description, /Les verbes irréguliers\./)
  assert.match(description, /80 notes/)
  assert.match(description, /par alice/)
  // The link holds the name only (its visible text is its name); the card around it shows the rest.
  assert.equal(link.textContent, 'Verbes irréguliers')
  const cardElement = container.firstElementChild as HTMLElement
  for (const pill of ['Français', 'English', '80 notes', 'il y a 2 j', 'par alice'])
    assert.ok(within(cardElement).getByText(pill), pill)
})

void test('CatalogueDeckCard (catalogue and home): languages, notes, relative time and author', () => {
  render(<CatalogueDeckCard locale="fr" deck={card()} now={NOW} />)
  const description = (
    screen.getByRole('link', { name: 'Verbes irréguliers' }).getAttribute('aria-describedby') ?? ''
  )
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ')
    .replace(/\s/g, ' ')
  assert.match(description, /80 notes/)
  assert.match(description, /il y a 2 j/)
  assert.match(description, /par alice/)
  assert.doesNotMatch(description, /compte supprimé/)
})

void test('CatalogueDeckCard: a deleted author’s handle is marked « (compte supprimé) », in English too', () => {
  const describe = (locale: 'fr' | 'en') => {
    const { unmount } = render(
      <CatalogueDeckCard locale={locale} deck={card({ authorDeleted: true })} now={NOW} />,
    )
    const text = (
      screen.getByRole('link', { name: 'Verbes irréguliers' }).getAttribute('aria-describedby') ??
      ''
    )
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ')
      .replace(/\s/g, ' ')
    unmount()
    return text
  }
  assert.match(describe('fr'), /par alice \(compte supprimé\)/)
  assert.match(describe('en'), /by alice \(account deleted\)/)
})

void test('catalogue card: a rated deck shows the « 4,3/5 · 12 avis » pill', () => {
  render(
    <CatalogueDeckCard
      locale="fr"
      deck={card({ rating: { average: 4.25, count: 12 } })}
      now={NOW}
    />,
  )
  assert.ok(screen.getByText('4,3/5 · 12 avis', { exact: false }))
})

// DeckCard renders pills as <span>s: order is read from the text
void test('catalogue card: « 2 suivis » after the rating pill, from one follower up, nothing at 0', () => {
  const { container } = render(
    <CatalogueDeckCard
      locale="fr"
      deck={card({ followers: 2, rating: { average: 4.25, count: 12 } })}
      now={NOW}
    />,
  )
  const text = container.textContent
  assert.ok(text.indexOf('4,3/5 · 12 avis') < text.indexOf('2 suivis'))
  assert.ok(text.indexOf('2 suivis') < text.indexOf('il y a'))
  cleanup()
  render(<CatalogueDeckCard locale="fr" deck={card({ followers: 0 })} now={NOW} />)
  assert.equal(screen.queryByText(/suivi/), null)
  cleanup()
  render(<CatalogueDeckCard locale="en" deck={card({ followers: 1 })} now={NOW} />)
  assert.ok(screen.getByText('1 follower'))
})

void test('catalogue card: a deck without ratings shows no rating pill', () => {
  render(<CatalogueDeckCard locale="fr" deck={card({ rating: null })} now={NOW} />)
  assert.equal(screen.queryByText('/5', { exact: false }), null)
})

void test('catalogue: big search, then the filters’ button and the sort menu, no language pills', () => {
  render(
    <CatalogueView
      locale="fr"
      result={page({ query: 'verbes', sort: 'name', language: 'en' })}
      now={NOW}
    />,
  )
  assert.ok(screen.getByRole('heading', { level: 1, name: t.title }))
  const search = screen.getByRole('search')
  assert.equal(search.getAttribute('method'), 'get')
  assert.equal(search.getAttribute('action'), '/fr/decks')
  const box = within(search).getByRole('searchbox', { name: t.searchLabel })
  assert.equal((box as HTMLInputElement).value, 'verbes')
  assert.ok(within(search).getByRole('button', { name: t.submit }))
  // The chosen language travels with a new search.
  assert.equal(
    search.querySelector<HTMLInputElement>('input[type="hidden"][name="lang"]')?.value,
    'en',
  )
  assert.equal(screen.queryByRole('navigation', { name: t.languageFilter }), null)
  // The filters' button: a checkbox (no script needed), checked since a filter is set, with the
  // number of filters set.
  const toggle = within(search).getByRole<HTMLInputElement>('checkbox', {
    name: new RegExp(`^${t.filters},\\s?1$`),
  })
  assert.equal(toggle.checked, true)
  assert.equal(toggle.getAttribute('aria-controls'), 'catalogue-filters-panel')

  // The sort is a menu of links (a native disclosure), each keeping the rest of the request; the
  // form carries the current one so a new search keeps it.
  const menu = within(search).getByRole('list', { name: t.sortLabel, hidden: true })
  assert.equal(menu.closest('details')?.querySelector('summary')?.textContent, `${t.sortLabel}Nom`)
  assert.deepEqual(
    within(menu)
      .getAllByRole('link', { hidden: true })
      .map((link) => [
        link.textContent,
        link.getAttribute('href'),
        link.getAttribute('aria-current'),
      ]),
    [
      [t.sorts.relevant, '/fr/decks?q=verbes&lang=en', null],
      [t.sorts.followers, '/fr/decks?q=verbes&lang=en&sort=followers', null],
      [t.sorts.rating, '/fr/decks?q=verbes&lang=en&sort=rating', null],
      [t.sorts.newest, '/fr/decks?q=verbes&lang=en&sort=newest', null],
      [t.sorts.updated, '/fr/decks?q=verbes&lang=en&sort=updated', null],
      [t.sorts.name, '/fr/decks?q=verbes&lang=en&sort=name', 'true'],
      [t.sorts.size, '/fr/decks?q=verbes&lang=en&sort=size', null],
    ],
  )
  assert.equal(
    search.querySelector<HTMLInputElement>('input[type="hidden"][name="sort"]')?.value,
    'name',
  )
})

void test('catalogue: without a filter, the panel is closed and the language menu says « All languages »', () => {
  render(<CatalogueView locale="en" result={page()} now={NOW} />)
  const en = catalogueMessages.en.catalogue
  assert.equal(screen.getByRole<HTMLInputElement>('checkbox', { name: en.filters }).checked, false)
  assert.deepEqual(menuOf(en.languageLabel), [
    [en.anyLanguage, '/en/decks', 'true'],
    ['English', '/en/decks?lang=en', null],
    ['Français', '/en/decks?lang=fr', null],
  ])
  assert.equal(screen.queryByRole('link', { name: en.clearFilters, hidden: true }), null)
  // The menus' buttons say it short, to fit half a phone's width; the menus say it in full.
  const button = (name: string) =>
    screen.getByRole('list', { name, hidden: true }).closest('details')?.querySelector('summary')
      ?.textContent
  assert.equal(button(en.languageLabel), `${en.languageLabel}${en.anyShort}`)
  assert.equal(button(en.sizeLabel), `${en.sizeLabel}${en.anyShort}`)
})

void test('catalogue: a grid of whole-card links with languages, notes, update and author', () => {
  render(
    <CatalogueView
      locale="fr"
      result={page({
        total: 2,
        decks: [
          card(),
          card({ deckId: 'autre', href: '/fr/d/alice/autre', name: 'Autre', notes: 1 }),
        ],
      })}
      now={NOW}
    />,
  )
  assert.equal(screen.getByTestId('catalogue-total').textContent, t.results(2))
  const results = screen.getByRole('region', { name: t.results(2) })
  const items = within(results).getAllByRole('listitem')
  assert.equal(items.length, 2)
  for (const item of items) assert.equal(within(item).getAllByRole('link').length, 1)
  const first = within(results).getByRole('link', { name: 'Verbes irréguliers' })
  assert.equal(first.getAttribute('href'), '/fr/d/alice/verbes')
  // Pills: the shown edition's languages, its notes, the relative update; then the author.
  const firstItem = present(items[0])
  assert.ok(firstItem.contains(first))
  for (const text of ['Français', '80 notes', 'il y a 2 j', 'par alice'])
    assert.ok(within(firstItem).getByText(text), text)
  // Description as plain text (no Markdown marks).
  assert.ok(within(firstItem).getByText('Les verbes irréguliers, été comme hiver.'))
  assert.ok(within(results).getByText('1 note'))
  // One page: no pagination.
  assert.equal(screen.queryByRole('navigation', { name: t.pagination }), null)
})

void test('catalogue: pagination links are cursors that keep the search, tags, language and sort', () => {
  render(
    <CatalogueView
      locale="fr"
      result={page({
        query: 'a b',
        tags: ['verbs' as TagSlug, 'jlpt-n5' as TagSlug],
        language: 'fr',
        sort: 'name',
        total: 41,
        previous: 'PREV',
        next: 'NEXT',
      })}
      now={NOW}
    />,
  )
  const nav = screen.getByRole('navigation', { name: t.pagination })
  assert.equal(
    within(nav).getByRole('link', { name: t.previous }).getAttribute('href'),
    '/fr/decks?q=a+b&tag=verbs&tag=jlpt-n5&lang=fr&sort=name&before=PREV',
  )
  assert.equal(
    within(nav).getByRole('link', { name: t.next }).getAttribute('href'),
    '/fr/decks?q=a+b&tag=verbs&tag=jlpt-n5&lang=fr&sort=name&after=NEXT',
  )
})

void test('catalogue: a search past the cap says to refine it', () => {
  render(<CatalogueView locale="fr" result={page({ query: 'a', capped: true })} now={NOW} />)
  assert.ok(screen.getByText(t.capped))
  // The heading keeps an exact search's count: exact below 10,000, « more than 10,000 » above;
  // « more than 1,000 » only for near spellings, which are not counted further.
  const heading = (total: CataloguePage['total'], locale: 'fr' | 'en' = 'fr') => {
    cleanup()
    render(
      <CatalogueView
        locale={locale}
        result={page({ query: 'a', total, capped: true })}
        now={NOW}
      />,
    )
    assert.ok(screen.getByText(catalogueMessages[locale].catalogue.capped))
    return screen.getByTestId('catalogue-total').textContent
  }
  assert.equal(heading(4200), '4 200 decks')
  assert.equal(heading('many'), 'Plus de 10 000 decks')
  assert.equal(heading('over-cap'), 'Plus de 1 000 decks')
  assert.equal(heading('over-cap', 'en'), 'More than 1,000 decks')
})

void test('catalogue: no deck at all invites authors to publish the first one', () => {
  render(
    <CatalogueView locale="fr" result={page({ total: 0, decks: [], languages: [] })} now={NOW} />,
  )
  assert.ok(screen.getByRole('heading', { level: 2, name: t.emptyCatalogue }))
  assert.ok(screen.getByText(t.emptyCatalogueText))
  assert.equal(
    screen.getByRole('link', { name: t.publishFirst }).getAttribute('href'),
    '/fr/compte/decks',
  )
  // No grid of results (the sort menu is a list of its own).
  assert.equal(document.querySelector('section[aria-labelledby="catalogue-results"] ul'), null)
})

void test('catalogue: a search without result says so and offers to clear it', () => {
  render(
    <CatalogueView
      locale="fr"
      result={page({ query: 'zzzz', language: 'de', total: 0, decks: [] })}
      now={NOW}
    />,
  )
  assert.equal(screen.getByTestId('catalogue-total').textContent, t.results(0))
  assert.ok(screen.getByText(t.noResultText))
  assert.equal(screen.getByRole('link', { name: t.clear }).getAttribute('href'), '/fr/decks')
})

void test('CatalogueDeckCard: languages by their name (« Français »), never their code', () => {
  render(<CatalogueDeckCard locale="fr" deck={card({ languages: ['fr', 'en'] })} now={NOW} />)
  const link = screen.getByRole('link', { name: 'Verbes irréguliers' })
  const details = (link.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ')
  assert.match(details, /Français/)
  assert.match(details, /English/)
  assert.doesNotMatch(details, /\bfr\b/)
})

void test('catalogue: the page’s language comes first among the filters, and no search hint', () => {
  render(<CatalogueView locale="fr" result={page({ languages: ['de', 'en', 'fr'] })} now={NOW} />)
  assert.deepEqual(
    menuOf(t.languageLabel).map(([text]) => text),
    [t.anyLanguage, 'Français', 'Deutsch', 'English'],
  )
  assert.equal(screen.queryByText(/majuscules/), null)
})

void test('catalogue: the seven sorts, « Pertinents » first and chosen by default (FR and EN)', () => {
  render(<CatalogueView locale="fr" result={page()} now={NOW} />)
  const sorts = (name: string) =>
    within(screen.getByRole('list', { name, hidden: true })).getAllByRole('link', { hidden: true })
  const fr = sorts(t.sortLabel)
  assert.equal(fr.find((link) => link.getAttribute('aria-current'))?.textContent, 'Pertinents')
  // No `sort=` field for the default sort.
  assert.equal(document.querySelector('input[name="sort"]'), null)
  assert.deepEqual(
    fr.map((link) => link.textContent),
    [
      'Pertinents',
      'Plus suivis',
      'Mieux notés',
      'Plus récents',
      'Mis à jour récemment',
      'Nom',
      'Taille',
    ],
  )
  cleanup()
  render(<CatalogueView locale="en" result={page()} now={NOW} />)
  assert.deepEqual(
    sorts(catalogueMessages.en.catalogue.sortLabel).map((link) => link.textContent),
    ['Relevant', 'Most followed', 'Best rated', 'Newest', 'Recently updated', 'Name', 'Size'],
  )
})

void test('catalogue: no list of the most followed tags above the results', () => {
  render(
    <CatalogueView
      locale="fr"
      result={page({
        topTags: [{ slug: 'anatomie' as TagSlug, label: 'Anatomie', decks: 4, followers: 30 }],
      })}
      now={NOW}
    />,
  )
  assert.equal(screen.queryByRole('link', { name: 'Anatomie' }), null)
})

void test('catalogue: the panel holds a tag search, a language menu and a size menu; no licence field', () => {
  render(
    <CatalogueView
      locale="fr"
      result={page({
        tags: ['droit' as TagSlug, 'jlpt-n5' as TagSlug],
        tagLabels: ['Droit', 'JLPT N5'],
        language: 'en',
        license: 'CC-BY-4.0',
        size: 'medium',
      })}
      now={NOW}
    />,
  )
  const search = screen.getByRole('search')
  // The tags already chosen travel as hidden fields; the tag search adds one more `tag=`.
  const hidden = [...search.querySelectorAll<HTMLInputElement>('input[type="hidden"][name="tag"]')]
  assert.deepEqual(
    hidden.map((input) => input.value),
    ['droit', 'jlpt-n5'],
  )
  const add = within(search).getByRole<HTMLInputElement>('combobox', { name: t.addTag })
  assert.equal(add.name, 'tag')
  assert.equal(add.value, '')
  assert.equal(add.disabled, false)
  // Each chosen tag shows its label and can be taken off with a plain link (the licence of the
  // address kept, though the page has no field for it).
  const chosen = within(search).getByRole('list', { name: t.tagsLabel })
  assert.deepEqual(
    within(chosen)
      .getAllByRole('link')
      .map((link) => link.textContent),
    ['Droit×', 'JLPT N5×'],
  )
  assert.equal(
    within(search)
      .getByRole('link', { name: t.removeTag('Droit') })
      .getAttribute('href'),
    '/fr/decks?tag=jlpt-n5&lang=en&license=CC-BY-4.0&size=medium',
  )
  assert.equal(
    search.querySelector<HTMLInputElement>('input[type="hidden"][name="license"]')?.value,
    'CC-BY-4.0',
  )
  assert.equal(within(search).queryByRole('textbox', { name: 'Licence' }), null)
  // Language and size: menus of links, each choice applied at once, the rest kept; the form
  // carries the chosen ones to a new search.
  const keep = 'tag=droit&tag=jlpt-n5'
  assert.deepEqual(menuOf(t.languageLabel), [
    [t.anyLanguage, `/fr/decks?${keep}&license=CC-BY-4.0&size=medium`, null],
    ['Français', `/fr/decks?${keep}&lang=fr&license=CC-BY-4.0&size=medium`, null],
    ['English', `/fr/decks?${keep}&lang=en&license=CC-BY-4.0&size=medium`, 'true'],
  ])
  assert.deepEqual(menuOf(t.sizeLabel), [
    [t.anySize, `/fr/decks?${keep}&lang=en&license=CC-BY-4.0`, null],
    [t.sizes.small, `/fr/decks?${keep}&lang=en&license=CC-BY-4.0&size=small`, null],
    [t.sizes.medium, `/fr/decks?${keep}&lang=en&license=CC-BY-4.0&size=medium`, 'true'],
    [t.sizes.large, `/fr/decks?${keep}&lang=en&license=CC-BY-4.0&size=large`, null],
  ])
  assert.deepEqual(
    ['lang', 'size'].map(
      (name) =>
        search.querySelector<HTMLInputElement>(`input[type="hidden"][name="${name}"]`)?.value,
    ),
    ['en', 'medium'],
  )
  // Four filters set: the button counts them, the panel offers to clear them all (search kept).
  assert.ok(within(search).getByRole('checkbox', { name: new RegExp(`^${t.filters},\\s?4$`) }))
  assert.equal(
    within(search).getByRole('link', { name: t.clearFilters }).getAttribute('href'),
    '/fr/decks',
  )
})

void test('catalogue: five tags filtering, the tag search is off and says why', () => {
  const five = ['a1', 'b2', 'c3', 'd4', 'e5'] as TagSlug[]
  render(<CatalogueView locale="fr" result={page({ tags: five, tagLabels: five })} now={NOW} />)
  const add = screen.getByRole<HTMLInputElement>('combobox', { name: t.addTag })
  assert.equal(add.disabled, true)
  assert.ok(screen.getByText(t.tagsFull(5)))
})

void test('tag search: suggests existing tags not yet chosen, and choosing one sends the form', async () => {
  const asked: string[] = []
  const sent: (string | null)[][] = []
  render(
    <form
      onSubmit={(event) => {
        event.preventDefault()
        sent.push(new FormData(event.currentTarget).getAll('tag').map(String))
      }}
    >
      <label htmlFor="tag-search">{t.addTag}</label>
      <input type="hidden" name="tag" value="droit" />
      <TagSearch
        id="tag-search"
        label={t.tagSuggestions}
        taken={['droit']}
        suggest={async (prefix) => {
          asked.push(prefix)
          return [
            { slug: 'droit', label: 'Droit' },
            { slug: 'droit-civil', label: 'Droit civil' },
            { slug: 'droit-penal', label: 'Droit pénal' },
          ]
        }}
      />
    </form>,
  )
  const field = screen.getByRole<HTMLInputElement>('combobox', { name: t.addTag })
  fireEvent.change(field, { target: { value: 'dro' } })
  const list = await screen.findByRole('listbox', { name: t.tagSuggestions })
  assert.deepEqual(asked, ['dro'])
  assert.deepEqual(
    within(list)
      .getAllByRole('option')
      .map((option) => option.textContent),
    ['Droit civil', 'Droit pénal'],
  )
  assert.equal(field.getAttribute('aria-expanded'), 'true')
  // Arrows move, Enter chooses: the form goes with the chosen tag's slug added.
  fireEvent.keyDown(field, { key: 'ArrowDown' })
  fireEvent.keyDown(field, { key: 'ArrowDown' })
  assert.equal(field.getAttribute('aria-activedescendant'), 'tag-search-suggestions-1')
  fireEvent.keyDown(field, { key: 'Enter' })
  assert.deepEqual(sent, [['droit', 'droit-penal']])
  // Escape closes the list without choosing.
  fireEvent.change(field, { target: { value: 'droi' } })
  await screen.findByRole('option', { name: 'Droit civil' })
  fireEvent.keyDown(field, { key: 'Escape' })
  assert.equal(screen.queryByRole('listbox', { name: t.tagSuggestions }), null)
  assert.equal(sent.length, 1)
})

void test('catalogue: more than 10,000 decks, and a search past 1,000 says to refine it', () => {
  render(<CatalogueView locale="fr" result={page({ total: 'many', next: 'N' })} now={NOW} />)
  assert.equal(screen.getByTestId('catalogue-total').textContent, 'Plus de 10 000 decks')
  cleanup()
  render(<CatalogueView locale="en" result={page({ total: 'many' })} now={NOW} />)
  assert.equal(screen.getByTestId('catalogue-total').textContent, 'More than 10,000 decks')
  cleanup()
  render(
    <CatalogueView
      locale="fr"
      result={page({ query: 'a', total: 'many', capped: true })}
      now={NOW}
    />,
  )
  assert.ok(screen.getByText('Plus de 1 000 résultats : précisez votre recherche.'))
  assert.equal(t.results(12_345), '12 345 decks')
})

void test('catalogue card: its tags show their labels and lead to their pages, outside the card’s own link', () => {
  render(
    <CatalogueDeckCard
      locale="fr"
      deck={card({
        tags: [
          { slug: 'culture-generale' as TagSlug, label: 'Culture générale' },
          { slug: 'jlpt-n5' as TagSlug, label: 'JLPT N5' },
        ],
      })}
      now={NOW}
    />,
  )
  const tags = within(screen.getByRole('list', { name: t.cardTags })).getAllByRole('link')
  assert.deepEqual(
    tags.map((link) => [link.textContent, link.getAttribute('href')]),
    [
      ['Culture générale', '/fr/decks/tag/culture-generale'],
      ['JLPT N5', '/fr/decks/tag/jlpt-n5'],
    ],
  )
  const deck = screen.getByRole('link', { name: 'Verbes irréguliers' })
  for (const link of tags) assert.ok(!deck.contains(link))
  cleanup()
  render(<CatalogueDeckCard locale="fr" deck={card({ tags: [] })} now={NOW} />)
  assert.equal(screen.queryByRole('list', { name: t.cardTags }), null)
})

void test('tag page: the label as heading, its deck count, the same form and pages under its address', () => {
  render(
    <CatalogueView
      locale="fr"
      result={page({ tags: ['droit' as TagSlug, 'civil' as TagSlug], total: 41, next: 'NEXT' })}
      tag={{ slug: 'droit' as TagSlug, label: 'Droit' }}
      now={NOW}
    />,
  )
  assert.ok(screen.getByRole('heading', { level: 1, name: 'Droit' }))
  assert.equal(screen.getByTestId('catalogue-total').textContent, t.results(41))
  const search = screen.getByRole('search')
  assert.equal(search.getAttribute('action'), '/fr/decks/tag/droit')
  // The page's own tag is its address: not a field, not a parameter.
  const hidden = [...search.querySelectorAll<HTMLInputElement>('input[type="hidden"][name="tag"]')]
  assert.deepEqual(
    hidden.map((input) => input.value),
    ['civil'],
  )
  assert.equal(
    within(screen.getByRole('navigation', { name: t.pagination }))
      .getByRole('link', { name: t.next })
      .getAttribute('href'),
    '/fr/decks/tag/droit?tag=civil&after=NEXT',
  )
  // Back to the whole catalogue.
  assert.equal(
    screen
      .getByRole('link', { name: catalogueMessages.fr.deck.catalogueCrumb })
      .getAttribute('href'),
    '/fr/decks',
  )
})
