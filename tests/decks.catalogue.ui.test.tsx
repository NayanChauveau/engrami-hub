import './support/dom'
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { cleanup, render, screen, within } from '@testing-library/react/pure'
import type { CatalogueCard, CataloguePage } from '../src/modules/decks/application/catalogue'
import type { TagSlug } from '../src/modules/decks/domain/tags'
import { catalogueMessages } from '../src/modules/decks/catalogue-messages'
import { CatalogueView } from '../src/modules/decks/ui/CatalogueView'
import { CatalogueDeckCard } from '../src/modules/decks/ui/components/CatalogueDeckCard'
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

void test('catalogue: big search, language pills as links keeping q and sort, sort select', () => {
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
  // The language filter keeps working without JavaScript: the form carries it in its select.
  const language = within(search).getByRole<HTMLSelectElement>('combobox', {
    name: t.languageLabel,
  })
  assert.equal(language.value, 'en')

  const sort = within(search).getByRole<HTMLSelectElement>('combobox', { name: t.sortLabel })
  assert.equal(sort.name, 'sort')
  assert.equal(sort.value, 'name')
  assert.deepEqual(
    [...sort.options].map((option) => [option.value, option.textContent]),
    [
      ['relevant', t.sorts.relevant],
      ['followers', t.sorts.followers],
      ['rating', t.sorts.rating],
      ['newest', t.sorts.newest],
      ['updated', t.sorts.updated],
      ['name', t.sorts.name],
      ['size', t.sorts.size],
    ],
  )

  const filters = screen.getByRole('navigation', { name: t.languageFilter })
  const pills = within(filters).getAllByRole('link')
  assert.deepEqual(
    pills.map((pill) => pill.textContent),
    [t.anyLanguage, 'Français', 'English'],
  )
  assert.deepEqual(
    pills.map((pill) => pill.getAttribute('href')),
    [
      '/fr/decks?q=verbes&sort=name',
      '/fr/decks?q=verbes&lang=fr&sort=name',
      '/fr/decks?q=verbes&lang=en&sort=name',
    ],
  )
  // The language's own name, marked with its language; the active pill says so.
  assert.deepEqual(
    pills.map((pill) => [pill.getAttribute('lang'), pill.getAttribute('aria-current')]),
    [
      [null, null],
      ['fr', null],
      ['en', 'page'],
    ],
  )
})

void test('catalogue: « Toutes les langues » is the active pill without a filter', () => {
  render(<CatalogueView locale="en" result={page()} now={NOW} />)
  const en = catalogueMessages.en.catalogue
  const pills = within(screen.getByRole('navigation', { name: en.languageFilter })).getAllByRole(
    'link',
  )
  assert.deepEqual(
    pills.map((pill) => [
      pill.textContent,
      pill.getAttribute('href'),
      pill.getAttribute('aria-current'),
    ]),
    [
      [en.anyLanguage, '/en/decks', 'page'],
      ['English', '/en/decks?lang=en', null],
      ['Français', '/en/decks?lang=fr', null],
    ],
  )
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
  assert.equal(screen.queryByRole('list'), null)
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
  const filters = within(screen.getByRole('navigation', { name: t.languageFilter }))
    .getAllByRole('link')
    .map((link) => link.textContent)
  assert.deepEqual(filters, [t.anyLanguage, 'Français', 'Deutsch', 'English'])
  assert.equal(screen.queryByText(/majuscules/), null)
})

void test('catalogue: the seven sorts, « Pertinents » first and chosen by default (FR and EN)', () => {
  render(<CatalogueView locale="fr" result={page()} now={NOW} />)
  const sort = screen.getByRole<HTMLSelectElement>('combobox', { name: t.sortLabel })
  assert.equal(sort.value, 'relevant')
  assert.deepEqual(
    [...sort.options].map((option) => option.textContent),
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
  const en = screen.getByRole<HTMLSelectElement>('combobox', {
    name: catalogueMessages.en.catalogue.sortLabel,
  })
  assert.deepEqual(
    [...en.options].map((option) => option.textContent),
    ['Relevant', 'Most followed', 'Best rated', 'Newest', 'Recently updated', 'Name', 'Size'],
  )
})

void test('catalogue: the most followed tags are chips leading to their tag page', () => {
  render(
    <CatalogueView
      locale="fr"
      result={page({
        tags: ['droit' as TagSlug],
        topTags: [
          { slug: 'anatomie' as TagSlug, label: 'Anatomie', decks: 4, followers: 30 },
          { slug: 'droit' as TagSlug, label: 'Droit', decks: 2, followers: 10 },
        ],
      })}
      now={NOW}
    />,
  )
  const chips = within(screen.getByRole('navigation', { name: t.topTags })).getAllByRole('link')
  assert.deepEqual(
    chips.map((chip) => [
      chip.textContent,
      chip.getAttribute('href'),
      chip.getAttribute('aria-current'),
    ]),
    [
      ['Anatomie', '/fr/decks/tag/anatomie', null],
      ['Droit', '/fr/decks/tag/droit', 'page'],
    ],
  )
  cleanup()
  render(<CatalogueView locale="fr" result={page({ topTags: [] })} now={NOW} />)
  assert.equal(screen.queryByRole('navigation', { name: t.topTags }), null)
})

void test('catalogue: tags, language, licence and size are plain fields of the GET form', () => {
  render(
    <CatalogueView
      locale="fr"
      result={page({
        tags: ['droit' as TagSlug, 'jlpt-n5' as TagSlug],
        language: 'en',
        license: 'CC-BY-4.0',
        size: 'medium',
      })}
      now={NOW}
    />,
  )
  const search = screen.getByRole('search')
  // The tags already chosen travel as hidden fields; a text field adds one more `tag=`.
  const hidden = [...search.querySelectorAll<HTMLInputElement>('input[type="hidden"][name="tag"]')]
  assert.deepEqual(
    hidden.map((input) => input.value),
    ['droit', 'jlpt-n5'],
  )
  const add = within(search).getByRole<HTMLInputElement>('textbox', { name: t.addTag })
  assert.equal(add.name, 'tag')
  assert.equal(add.value, '')
  // Each chosen tag can be taken off with a plain link.
  assert.equal(
    within(search)
      .getByRole('link', { name: t.removeTag('droit') })
      .getAttribute('href'),
    '/fr/decks?tag=jlpt-n5&lang=en&license=CC-BY-4.0&size=medium',
  )
  const language = within(search).getByRole<HTMLSelectElement>('combobox', {
    name: t.languageLabel,
  })
  assert.equal(language.name, 'lang')
  assert.equal(language.value, 'en')
  assert.deepEqual(
    [...language.options].map((option) => option.value),
    ['', 'fr', 'en'],
  )
  const license = within(search).getByRole<HTMLInputElement>('textbox', { name: t.licenseLabel })
  assert.equal(license.name, 'license')
  assert.equal(license.value, 'CC-BY-4.0')
  const size = within(search).getByRole<HTMLSelectElement>('combobox', { name: t.sizeLabel })
  assert.equal(size.name, 'size')
  assert.equal(size.value, 'medium')
  assert.deepEqual(
    [...size.options].map((option) => [option.value, option.textContent]),
    [
      ['', t.anySize],
      ['small', t.sizes.small],
      ['medium', t.sizes.medium],
      ['large', t.sizes.large],
    ],
  )
  // No hidden `lang`: the select carries it.
  assert.equal(search.querySelector('input[type="hidden"][name="lang"]'), null)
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

void test('catalogue card: its tags lead to their pages, outside the card’s own link', () => {
  render(
    <CatalogueDeckCard
      locale="fr"
      deck={card({ tags: ['grammaire' as TagSlug, 'jlpt-n5' as TagSlug] })}
      now={NOW}
    />,
  )
  const tags = within(screen.getByRole('list', { name: t.cardTags })).getAllByRole('link')
  assert.deepEqual(
    tags.map((link) => [link.textContent, link.getAttribute('href')]),
    [
      ['grammaire', '/fr/decks/tag/grammaire'],
      ['jlpt-n5', '/fr/decks/tag/jlpt-n5'],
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
