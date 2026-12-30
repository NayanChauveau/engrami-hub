import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { fakeGitHub, type FakeGitHub } from '../src/modules/decks/adapters/github/fake'
import {
  CARD_SUGGESTION_LIMITS,
  cardSuggestionsUseCases,
  suggestionRetention,
  takesSuggestions,
  type CardSuggestionsStore,
  type SuggestionReportNotice,
  type SuggestionTarget,
} from '../src/modules/decks/application/card-suggestions'
import type { BrokenReason, DeckLink } from '../src/modules/decks/application/github-links'
import type { StoredNote } from '../src/modules/decks/application/note-search'
import { cleanIndexText } from '../src/modules/decks/domain/note-index'
import type { SuggestionInput } from '../src/modules/decks/domain/card-suggestion'
import type { CardTemplate } from '../src/modules/decks/domain/preview'

const NOW = new Date('2026-12-29T10:00:00Z')
const HANDLE = 'ada'
const REF = { handle: HANDLE, deckId: 'demo-deck' }
const DECK = 7
const EDITION = 70
const CUSTOMER = 1
/** A link made by Suggest a fix before verified publishing: suggestions on, publishing off. */
const LINK_SETTINGS = {
  suggestions: true,
  publishing: false,
  publishBranch: 'main',
  publishWorkflow: 'deck.yml',
  lastVerifiedPublishAt: null,
}
const sha = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')

interface Row {
  id: number
  deck: number
  edition: string
  version: string
  guid: string
  field: string
  customer: number | null
  reportTokenHash: string
  createdAt: Date
  issueNumber: number | null
  issueUrl: string | null
  reportedAt: Date | null
  reportNote: string | null
  settledAt: Date | null
  outcome: 'dismissed' | 'blocked' | null
}

/** In-memory store with the SQL store's semantics (windows on created rows, one block per account). */
function memoryStore(options: { status?: 'approved' | 'hidden' | 'pending' } = {}) {
  const rows: Row[] = []
  const blocks = new Map<number, { reason: string; at: Date }>()
  let next = 1
  const store: CardSuggestionsStore = {
    target: (ref, edition) =>
      Promise.resolve(
        ref.handle === HANDLE &&
          ref.deckId === 'demo-deck' &&
          edition === 'capitales' &&
          (options.status ?? 'approved') === 'approved'
          ? ({
              deck: DECK,
              edition: EDITION,
              code: 'capitales',
              deckName: 'Capitales',
              version: '2026.12',
            } satisfies SuggestionTarget)
          : null,
      ),
    isBlocked: (customer) => Promise.resolve(blocks.has(customer)),
    usage(customer, deck, at) {
      const since = (ms: number) =>
        rows.filter((row) => row.createdAt.getTime() > at.getTime() - ms)
      return Promise.resolve({
        accountHour: since(3_600_000).filter((row) => row.customer === customer).length,
        accountDay: since(86_400_000).filter((row) => row.customer === customer).length,
        deckDay: since(86_400_000).filter((row) => row.deck === deck).length,
      })
    },
    add(row) {
      const id = next++
      rows.push({
        id,
        deck: row.deck,
        edition: row.edition,
        version: row.version,
        guid: row.guid,
        field: row.field,
        customer: row.customer,
        reportTokenHash: row.reportTokenHash,
        createdAt: row.at,
        issueNumber: null,
        issueUrl: null,
        reportedAt: null,
        reportNote: null,
        settledAt: null,
        outcome: null,
      })
      return Promise.resolve(id)
    },
    complete(id, issue) {
      const row = rows.find((candidate) => candidate.id === id)
      if (row) Object.assign(row, { issueNumber: issue.number, issueUrl: issue.url })
      return Promise.resolve()
    },
    remove(id) {
      const index = rows.findIndex((row) => row.id === id)
      if (index >= 0) rows.splice(index, 1)
      return Promise.resolve()
    },
    report(id, hash, note, at) {
      const row = rows.find(
        (candidate) => candidate.id === id && candidate.reportTokenHash === hash,
      )
      if (!row) return Promise.resolve({ outcome: 'unknown' })
      if (row.reportedAt) return Promise.resolve({ outcome: 'already' })
      Object.assign(row, { reportedAt: at, reportNote: note })
      return Promise.resolve({ outcome: 'reported', deck: row.deck })
    },
    settle(id, outcome, at) {
      const row = rows.find((candidate) => candidate.id === id)
      if (!row?.reportedAt || row.settledAt) return Promise.resolve(false)
      Object.assign(row, { settledAt: at, outcome })
      return Promise.resolve(true)
    },
    block(customer, reason, at) {
      const fresh = !blocks.has(customer)
      if (fresh) blocks.set(customer, { reason, at })
      for (const row of rows)
        if (row.customer === customer && row.reportedAt && !row.settledAt)
          Object.assign(row, { settledAt: at, outcome: 'blocked' })
      return Promise.resolve(fresh)
    },
    purge: ({ customersBefore, rowsBefore }) => {
      let customers = 0
      for (const row of rows)
        if (row.customer !== null && row.createdAt < customersBefore) {
          row.customer = null
          customers++
        }
      const before = rows.length
      for (let i = rows.length - 1; i >= 0; i--)
        if ((rows[i]?.createdAt ?? NOW) < rowsBefore) rows.splice(i, 1)
      return Promise.resolve({ customers, rows: before - rows.length })
    },
  }
  return { store, rows, blocks }
}

const LONG = 'g'.repeat(400)
const NOTES: StoredNote[] = [
  {
    guid: 'abc123',
    notetype: 'basic',
    fields: [
      ['Front', 'Capitale de la France'],
      ['Back', 'Paris'],
    ],
  },
  {
    guid: 'rich1',
    notetype: 'basic',
    fields: [['Back', '<table><tr><td>Paris</td></tr></table>']],
  },
  { guid: LONG, notetype: LONG, fields: [[LONG, 'Paris']] },
  { guid: 'sp ace', notetype: 'basic', fields: [['Back', 'Paris']] },
  {
    guid: 'fr-geo-loire',
    notetype: 'basic',
    fields: [
      ['NoteId', 'fr-geo-loire'],
      ['Question', 'Quel cours d’eau est surligné sur la carte ?'],
      ['Answer', 'Loire'],
    ],
  },
]
const NOTE: StoredNote = {
  guid: 'abc123',
  notetype: 'basic',
  fields: [
    ['Front', 'Capitale de la France'],
    ['Back', 'Paris'],
  ],
}

function setup(
  options: {
    status?: 'approved' | 'hidden' | 'pending'
    link?: DeckLink | null
    at?: () => Date
    allow?: () => boolean
    notetypes?: () => Promise<never>
    templates?: CardTemplate[]
  } = {},
) {
  const memory = memoryStore(options)
  const github: FakeGitHub = fakeGitHub()
  const broken: { deck: number; reason: BrokenReason }[] = []
  const renamed: { owner: string; name: string }[] = []
  const notices: SuggestionReportNotice[] = []
  const logs: string[] = []
  let link: DeckLink | null =
    options.link === undefined
      ? {
          deck: DECK,
          installation: 5,
          repositoryId: 9,
          owner: 'ada',
          name: 'capitales',
          ownerId: 1000,
          defaultBranch: 'main',
          private: false,
          broken: null,
          ...LINK_SETTINGS,
        }
      : options.link
  let tokens = 0
  const use = cardSuggestionsUseCases({
    store: memory.store,
    notes: {
      search: (_edition, query) =>
        Promise.resolve(
          NOTES.filter(
            (note) =>
              (query === 'paris' && note.guid === 'abc123') ||
              (query === 'loire' && note.guid === 'fr-geo-loire'),
          ),
        ),
      note: (edition, guid) =>
        Promise.resolve(
          edition === EDITION
            ? (NOTES.find((note) => note.guid === cleanIndexText(guid)) ?? null)
            : null,
        ),
      notetypes: () =>
        options.notetypes?.() ??
        Promise.resolve([
          {
            id: 'basic',
            name: 'Basique',
            kind: 'standard',
            fields: ['Front', 'Back'],
            templates: options.templates ?? [],
            css: '',
          },
        ]),
    },
    links: {
      forDeck: () => Promise.resolve(link),
      markBroken: (deck, reason) => {
        broken.push({ deck, reason })
        if (link) link = { ...link, broken: reason }
        return Promise.resolve()
      },
      refreshName: (_deck, owner, name) => {
        renamed.push({ owner, name })
        return Promise.resolve()
      },
    },
    github,
    allow: options.allow ?? (() => true),
    now: options.at ?? (() => NOW),
    token: () => `token-${++tokens}`,
    hash: sha,
    log: (message) => {
      logs.push(message)
    },
    notify: (notice) => {
      notices.push(notice)
      return Promise.resolve()
    },
    origin: 'https://engrami.test',
    site: 'engrami.test',
  })
  return { use, github, broken, renamed, notices, logs, ...memory }
}

const input = (over: Partial<SuggestionInput> = {}): SuggestionInput => ({
  edition: 'capitales',
  guid: 'abc123',
  field: 'Back',
  text: 'Paris (75)',
  locale: 'fr',
  ...over,
})

void test('a send opens the issue, stores the row and keeps only the hash of the report token', async () => {
  const { use, github, rows } = setup()
  const result = await use.send(CUSTOMER, REF, input({ name: ' Ada ', why: ' Précision ' }))
  assert.deepEqual(result, { ok: true, issueUrl: 'https://github.com/ada/capitales/issues/1' })
  assert.equal(github.issues.length, 1)
  const issue = github.issues[0]?.issue
  assert.equal(issue?.label, 'engrami-suggestion')
  assert.deepEqual(github.issues[0]?.link, {
    installation: 5,
    repositoryId: 9,
    owner: 'ada',
    name: 'capitales',
  })
  const [row] = rows
  assert.ok(row)
  assert.equal(row.issueNumber, 1)
  assert.equal(row.issueUrl, 'https://github.com/ada/capitales/issues/1')
  assert.equal(row.customer, CUSTOMER)
  assert.equal(row.edition, 'capitales')
  assert.equal(row.version, '2026.12')
  assert.equal(row.guid, 'abc123')
  assert.equal(row.field, 'Back')
  assert.equal(row.reportTokenHash, sha('token-1'))
  assert.ok(!JSON.stringify(row).includes('Paris (75)'), 'no learner text is stored')
  assert.ok(!JSON.stringify(row).includes('token-1'))
  // The issue names the report address with the row's id and the token itself.
  assert.ok(issue.body.includes(`https://engrami.test/fr/suggestions/signaler/${row.id}?t=token-1`))
  assert.ok(issue.body.includes('https://engrami.test/fr/d/ada/demo-deck'))
  assert.ok(issue.body.includes('Capitales'))
  assert.ok(issue.body.includes('engrami.test'))
  assert.ok(issue.title.includes('Capitale de la France'))
  assert.ok(issue.body.includes('Paris (75)'))
  assert.ok(issue.body.includes('Précision'))
})

void test('a rich field is sent as a described fix, and the facts of the issue are cut to 300 characters', async () => {
  const { use, github } = setup()
  assert.deepEqual(
    await use.send(CUSTOMER, REF, {
      edition: 'capitales',
      guid: 'abc123',
      field: 'Back',
      described: 'x',
      locale: 'fr',
    }),
    { ok: false, error: 'invalid' },
    'a plain field is edited as text',
  )
  const rich = await use.send(CUSTOMER, REF, {
    edition: 'capitales',
    guid: 'rich1',
    field: 'Back',
    described: 'Ajouter la population',
    locale: 'en',
  })
  assert.equal(rich.ok, true)
  const body = github.issues[0]?.issue.body ?? ''
  assert.ok(body.includes('Ajouter la population'))
  assert.ok(body.includes('Described fix'))
  assert.ok(github.issues[0]?.issue.title.startsWith('Suggested fix'))
  assert.ok(body.includes('https://engrami.test/en/suggestions/signaler/'))

  const long = await use.send(CUSTOMER, REF, {
    edition: 'capitales',
    guid: LONG,
    field: LONG,
    text: 'Lyon',
    locale: 'fr',
  })
  assert.equal(long.ok, true)
  const longBody = github.issues[1]?.issue.body ?? ''
  assert.ok(longBody.includes(`\`${'g'.repeat(300)}\``), 'guid, field and notetype are cut to 300')
  assert.ok(!longBody.includes('g'.repeat(301)))
})

void test('the 6th send in an hour, the 21st in a day and the 31st on a deck are rate limited', async () => {
  const hour = setup()
  for (let i = 0; i < CARD_SUGGESTION_LIMITS.perHour; i++) {
    assert.equal((await hour.use.send(CUSTOMER, REF, input({ text: `Paris ${i}` }))).ok, true)
  }
  assert.deepEqual(await hour.use.send(CUSTOMER, REF, input({ text: 'Paris 6' })), {
    ok: false,
    error: 'rate_limited',
  })
  assert.equal(hour.github.issues.length, 5, 'the refused one never reached GitHub')
  assert.equal(hour.rows.length, 5, 'and left no row')
  // Another account is not affected.
  assert.equal((await hour.use.send(2, REF, input())).ok, true)

  // The day: an hour later the hourly window is clear, the daily one is not.
  let clock = NOW.getTime()
  const day = setup({ at: () => new Date(clock) })
  for (let i = 0; i < CARD_SUGGESTION_LIMITS.perDay; i++) {
    clock += 13 * 60_000 // 13 minutes apart: never more than 5 in an hour
    assert.equal(
      (await day.use.send(CUSTOMER, REF, input({ text: `Paris ${i}` }))).ok,
      true,
      `${i}`,
    )
  }
  clock += 13 * 60_000
  assert.deepEqual(await day.use.send(CUSTOMER, REF, input()), { ok: false, error: 'rate_limited' })
  // A day after the first one, a slot frees up.
  clock += 24 * 3_600_000
  assert.equal((await day.use.send(CUSTOMER, REF, input())).ok, true)

  // The deck: 30 a day from many accounts.
  const deck = setup()
  for (let account = 1; account <= CARD_SUGGESTION_LIMITS.perDeckPerDay; account++) {
    assert.equal((await deck.use.send(account, REF, input())).ok, true, `${account}`)
  }
  assert.deepEqual(await deck.use.send(99, REF, input()), { ok: false, error: 'rate_limited' })
})

void test('a failed send does not count: the limits are counted on rows that reached GitHub', async () => {
  const { use, github, rows } = setup()
  github.set({ createIssue: { ok: false, error: 'unavailable' } })
  for (let i = 0; i < 8; i++) {
    assert.deepEqual(await use.send(CUSTOMER, REF, input()), { ok: false, error: 'unavailable' })
  }
  assert.equal(rows.length, 0, 'nothing stored on failure')
})

void test('the process-wide backstop refuses once over its limit, before anything is stored', async () => {
  const memory = memoryStore()
  let allowed = true
  const use = cardSuggestionsUseCases({
    store: memory.store,
    notes: {
      search: () => Promise.resolve([]),
      note: () => Promise.resolve(NOTE),
      notetypes: () => Promise.resolve([]),
    },
    links: {
      forDeck: () =>
        Promise.resolve({
          deck: DECK,
          installation: 1,
          repositoryId: 1,
          owner: 'a',
          name: 'b',
          ownerId: 1000,
          defaultBranch: 'main',
          private: false,
          broken: null,
          ...LINK_SETTINGS,
        }),
      markBroken: () => Promise.resolve(),
      refreshName: () => Promise.resolve(),
    },
    github: fakeGitHub(),
    allow: () => allowed,
    now: () => NOW,
    token: () => 't',
    hash: sha,
    log: () => undefined,
    notify: () => Promise.resolve(),
    origin: 'https://engrami.test',
    site: 'engrami.test',
  })
  allowed = false
  assert.deepEqual(await use.send(CUSTOMER, REF, input()), { ok: false, error: 'rate_limited' })
  assert.equal(memory.rows.length, 0)
})

void test('a blocked account sends nothing', async () => {
  const { use, github } = setup()
  assert.deepEqual(await use.block(CUSTOMER, ' abus répétés '), { ok: true })
  assert.deepEqual(await use.send(CUSTOMER, REF, input()), { ok: false, error: 'blocked' })
  assert.equal(github.issues.length, 0)
  assert.equal((await use.send(2, REF, input())).ok, true, 'other accounts are not affected')
})

void test('a deck that is not published, or has no working link, is refused', async () => {
  for (const status of ['pending', 'hidden'] as const) {
    const { use, github } = setup({ status })
    assert.deepEqual(await use.send(CUSTOMER, REF, input()), { ok: false, error: 'not_found' })
    assert.equal(await use.note(REF, 'capitales', 'abc123'), null)
    assert.deepEqual(await use.search(REF, 'capitales', 'paris'), [])
    assert.equal(github.issues.length, 0)
  }
  const unknown = setup()
  assert.deepEqual(await unknown.use.send(CUSTOMER, { handle: 'x', deckId: 'y' }, input()), {
    ok: false,
    error: 'not_found',
  })
  assert.deepEqual(await unknown.use.send(CUSTOMER, REF, input({ edition: 'autre' })), {
    ok: false,
    error: 'not_found',
  })
  const none = setup({ link: null })
  assert.deepEqual(await none.use.send(CUSTOMER, REF, input()), { ok: false, error: 'not_linked' })
  assert.equal(await none.use.note(REF, 'capitales', 'abc123'), null)
  assert.deepEqual(await none.use.search(REF, 'capitales', 'paris'), [])
  const broken = setup({
    link: {
      deck: DECK,
      installation: 5,
      repositoryId: 9,
      owner: 'm',
      name: 'c',
      ownerId: 1000,
      defaultBranch: 'main',
      private: false,
      broken: 'uninstalled',
      ...LINK_SETTINGS,
    },
  })
  assert.deepEqual(await broken.use.send(CUSTOMER, REF, input()), {
    ok: false,
    error: 'not_linked',
  })
  assert.equal(await broken.use.note(REF, 'capitales', 'abc123'), null)
})

void test('a deck whose link has suggestions off takes none: refused like an unlinked deck', async () => {
  const off: DeckLink = {
    deck: DECK,
    installation: 5,
    repositoryId: 9,
    owner: 'm',
    name: 'c',
    ownerId: 1000,
    defaultBranch: 'main',
    private: false,
    broken: null,
    ...LINK_SETTINGS,
    suggestions: false,
    publishing: true,
  }
  const { use, github, rows } = setup({ link: off })
  assert.deepEqual(await use.send(CUSTOMER, REF, input()), { ok: false, error: 'not_linked' })
  assert.deepEqual(await use.access(REF, 'capitales'), { kind: 'not_linked' })
  assert.equal(await use.note(REF, 'capitales', 'abc123'), null)
  assert.deepEqual(await use.search(REF, 'capitales', 'paris'), [])
  assert.equal(github.issues.length, 0)
  assert.equal(rows.length, 0)
  assert.equal(takesSuggestions(off), false)
  assert.equal(takesSuggestions({ ...off, suggestions: true }), true)
  assert.equal(takesSuggestions({ ...off, suggestions: true, broken: 'uninstalled' }), false)
  assert.equal(takesSuggestions(null), false)
})

void test('a note or a field the latest version no longer has is note_changed', async () => {
  const { use, github, rows } = setup()
  assert.deepEqual(await use.send(CUSTOMER, REF, input({ guid: 'gone' })), {
    ok: false,
    error: 'note_changed',
  })
  assert.deepEqual(await use.send(CUSTOMER, REF, input({ field: 'Renamed' })), {
    ok: false,
    error: 'note_changed',
  })
  assert.equal(github.issues.length, 0)
  assert.equal(rows.length, 0)
})

void test('the suggestion is checked: blank fields, unchanged text, too long', async () => {
  const { use, github } = setup()
  assert.deepEqual(await use.send(CUSTOMER, REF, input({ guid: ' ' })), {
    ok: false,
    error: 'invalid',
  })
  assert.deepEqual(await use.send(CUSTOMER, REF, input({ text: 'Paris' })), {
    ok: false,
    error: 'unchanged',
  })
  assert.deepEqual(await use.send(CUSTOMER, REF, input({ why: 'x'.repeat(1001) })), {
    ok: false,
    error: 'too_long',
  })
  assert.equal(github.issues.length, 0)
})

void test('GitHub gone marks the link uninstalled; issues disabled marks it; both answer not_linked and store nothing', async () => {
  const gone = setup()
  gone.github.set({ createIssue: { ok: false, error: 'gone' } })
  assert.deepEqual(await gone.use.send(CUSTOMER, REF, input()), { ok: false, error: 'not_linked' })
  assert.deepEqual(gone.broken, [{ deck: DECK, reason: 'uninstalled' }])
  assert.equal(gone.rows.length, 0)
  // The link is broken now: the next send never reaches GitHub.
  assert.deepEqual(await gone.use.send(CUSTOMER, REF, input()), { ok: false, error: 'not_linked' })

  const disabled = setup()
  disabled.github.set({ createIssue: { ok: false, error: 'issues_disabled' } })
  assert.deepEqual(await disabled.use.send(CUSTOMER, REF, input()), {
    ok: false,
    error: 'not_linked',
  })
  assert.deepEqual(disabled.broken, [{ deck: DECK, reason: 'issues_disabled' }])
  assert.equal(disabled.rows.length, 0)
})

void test('an unavailable GitHub leaves the link alone and stores nothing; a thrown error too', async () => {
  const down = setup()
  down.github.set({ createIssue: { ok: false, error: 'unavailable' } })
  assert.deepEqual(await down.use.send(CUSTOMER, REF, input()), { ok: false, error: 'unavailable' })
  assert.deepEqual(down.broken, [])
  assert.equal(down.rows.length, 0)

  const thrown = setup()
  thrown.github.createIssue = () => Promise.reject(new Error('socket'))
  await assert.rejects(thrown.use.send(CUSTOMER, REF, input()), /socket/)
  assert.equal(thrown.rows.length, 0)
})

void test('success refreshes the repository name when GitHub says it moved', async () => {
  const moved = setup()
  moved.github.set({
    createIssue: {
      ok: true,
      number: 4,
      url: 'https://github.com/ada/capitales-2/issues/4',
      owner: 'ada',
      name: 'capitales-2',
    },
  })
  assert.equal((await moved.use.send(CUSTOMER, REF, input())).ok, true)
  assert.deepEqual(moved.renamed, [{ owner: 'ada', name: 'capitales-2' }])
  const same = setup()
  assert.equal((await same.use.send(CUSTOMER, REF, input())).ok, true)
  assert.deepEqual(same.renamed, [])
})

void test('note() and search() answer for a working link: fields as text and stored HTML', async () => {
  const { use } = setup()
  assert.deepEqual(await use.note(REF, 'capitales', 'abc123'), {
    guid: 'abc123',
    notetype: 'Basique',
    deckName: 'Capitales',
    version: '2026.12',
    fields: [
      {
        name: 'Front',
        html: 'Capitale de la France',
        text: { kind: 'plain', text: 'Capitale de la France', media: [] },
      },
      { name: 'Back', html: 'Paris', text: { kind: 'plain', text: 'Paris', media: [] } },
    ],
  })
  assert.equal(await use.note(REF, 'capitales', 'gone'), null)
  assert.deepEqual(await use.search(REF, 'capitales', 'paris'), [
    { guid: 'abc123', question: 'Capitale de la France', answer: '' },
  ])
})

// The deck's first field is the note's id, which learners never see: results and the issue's title
// show the question its card asks, the result also the answer that tells apart same questions.
const ID_FIRST: CardTemplate[] = [
  {
    name: 'Carte',
    front: '<div class="eyebrow">GÉOGRAPHIE</div><h1>{{Question}}</h1>',
    back: '{{FrontSide}}<h2>{{Answer}}</h2>',
  },
]

void test("search shows the card's question and answer, never the note's id", async () => {
  const { use } = setup({ templates: ID_FIRST })
  assert.deepEqual(await use.search(REF, 'capitales', 'loire'), [
    {
      guid: 'fr-geo-loire',
      question: 'Quel cours d’eau est surligné sur la carte ?',
      answer: 'Loire',
    },
  ])
})

void test("the issue's title shows the card's question, its body the note's id", async () => {
  const { use, github } = setup({ templates: ID_FIRST })
  const result = await use.send(
    CUSTOMER,
    REF,
    input({ guid: 'fr-geo-loire', field: 'Answer', text: 'La Loire' }),
  )
  assert.equal(result.ok, true)
  const [sent] = github.issues
  assert.ok(sent)
  assert.equal(
    sent.issue.title,
    'Correction suggérée · Answer · Quel cours d’eau est surligné sur la carte ?',
  )
  assert.ok(sent.issue.body.includes('`fr-geo-loire`'))
})

void test('an abuse report needs the token: wrong token refused, the first note is kept, the editor told once', async () => {
  const { use, rows, notices } = setup()
  await use.send(CUSTOMER, REF, input())
  const id = rows[0]?.id ?? 0
  assert.deepEqual(await use.report(id, 'wrong', 'note'), { ok: false, error: 'not_found' })
  assert.deepEqual(await use.report(id + 1, 'token-1', 'note'), { ok: false, error: 'not_found' })
  assert.equal(rows[0]?.reportedAt, null)
  assert.deepEqual(await use.report(id, 'token-1', ' Insultes '), { ok: true })
  assert.equal(rows[0].reportNote, 'Insultes')
  assert.deepEqual(await use.report(id, 'token-1', 'Autre note'), { ok: true })
  assert.equal(rows[0].reportNote, 'Insultes', 'the second report keeps the first note')
  assert.deepEqual(notices, [{ id, deck: DECK }])
  assert.deepEqual(await use.report(id, 'token-1', 'x'.repeat(1001)), {
    ok: false,
    error: 'too_long',
  })
})

void test("dismiss settles a reported suggestion once; block settles the account's open reports", async () => {
  const { use, rows } = setup()
  await use.send(CUSTOMER, REF, input({ text: 'Paris 1' }))
  await use.send(CUSTOMER, REF, input({ text: 'Paris 2' }))
  await use.send(2, REF, input({ text: 'Paris 3' }))
  const [first, second, third] = rows
  assert.ok(first && second && third)
  assert.equal(await use.dismiss(first.id), false, 'not reported: nothing to settle')
  await use.report(first.id, 'token-1', '')
  await use.report(second.id, 'token-2', '')
  await use.report(third.id, 'token-3', '')
  assert.equal(await use.dismiss(first.id), true)
  assert.equal(first.outcome, 'dismissed')
  assert.equal(await use.dismiss(first.id), false, 'already settled')
  assert.deepEqual(await use.block(CUSTOMER, 'abus'), { ok: true })
  assert.equal(second.outcome, 'blocked')
  assert.equal(first.outcome, 'dismissed', 'a settled one is left as it is')
  assert.equal(third.settledAt, null, 'another account is untouched')
  assert.deepEqual(await use.block(CUSTOMER, ' '), { ok: false, error: 'reason_required' })
  assert.deepEqual(await use.block(CUSTOMER, 'x'.repeat(1001)), { ok: false, error: 'too_long' })
})

void test('the purge erases the customer after 90 days and the rows after a year', async () => {
  assert.deepEqual(suggestionRetention(NOW), {
    customersBefore: new Date('2026-09-30T10:00:00Z'),
    rowsBefore: new Date('2025-12-29T10:00:00Z'),
  })
  const day = 86_400_000
  let clock = NOW.getTime()
  const { use, rows } = setup({ at: () => new Date(clock) })
  await use.send(CUSTOMER, REF, input({ text: 'Paris 1' }))
  clock += 150 * day
  await use.send(2, REF, input({ text: 'Paris 2' }))
  clock += 50 * day
  // 200 days after the first, 50 after the second.
  assert.deepEqual(await use.purge(new Date(clock)), { customers: 1, rows: 0 })
  assert.deepEqual(
    rows.map((row) => row.customer),
    [null, 2],
  )
  clock += 170 * day
  // 370 days after the first: the row goes; the second is 270 days old (customer erased, row kept).
  assert.deepEqual(await use.purge(new Date(clock)), { customers: 1, rows: 1 })
  assert.equal(rows.length, 1)
  assert.equal(rows[0]?.customer, null)
})

void test('the site-wide backstop is touched only by sends that reach GitHub', async () => {
  let calls = 0
  const { use, github } = setup({
    allow: () => {
      calls++
      return true
    },
  })
  for (let i = 0; i < 5; i++) await use.send(CUSTOMER, REF, input({ text: `Paris ${i}` }))
  assert.equal(calls, 5)
  for (let i = 0; i < 200; i++) await use.send(CUSTOMER, REF, input({ text: `Lyon ${i}` }))
  assert.equal(calls, 5, 'an account over its limit leaves the backstop alone')
  assert.equal(github.issues.length, 5)
  assert.equal((await use.send(2, REF, input())).ok, true)
  assert.equal(calls, 6)
})

void test('an issue that exists is reported as sent even if recording it fails', async () => {
  const { use, store, logs, rows } = setup()
  store.complete = () => Promise.reject(new Error('db down'))
  const result = await use.send(CUSTOMER, REF, input())
  assert.deepEqual(result, { ok: true, issueUrl: 'https://github.com/ada/capitales/issues/1' })
  assert.equal(logs.length, 1)
  assert.equal(rows.length, 1, 'the row stays: the issue exists and its report link works')
  const renamed = setup()
  renamed.github.set({
    createIssue: {
      ok: true,
      number: 2,
      url: 'https://github.com/x/y/issues/2',
      owner: 'x',
      name: 'y',
    },
  })
  renamed.store.complete = () => Promise.resolve()
  assert.equal((await renamed.use.send(CUSTOMER, REF, input())).ok, true)
})

void test('a failure after the row exists and before GitHub deletes the row', async () => {
  const { use, rows, github } = setup({ notetypes: () => Promise.reject(new Error('boom')) })
  await assert.rejects(use.send(CUSTOMER, REF, input()), /boom/)
  assert.equal(rows.length, 0)
  assert.equal(github.issues.length, 0)
  const limited = setup()
  limited.store.usage = () => Promise.reject(new Error('count failed'))
  await assert.rejects(limited.use.send(CUSTOMER, REF, input()), /count failed/)
  assert.equal(limited.rows.length, 0)
})

void test("the stored and printed guid is the index's own, and the locale must be known", async () => {
  const { use, rows, github } = setup()
  const sent = await use.send(CUSTOMER, REF, input({ guid: 'sp\u0001ace', text: 'Lyon' }))
  assert.equal(sent.ok, true)
  assert.equal(rows[0]?.guid, 'sp ace')
  assert.ok(github.issues[0]?.issue.body.includes('`sp ace`'))
  assert.ok(!github.issues[0]?.issue.body.includes('\u0001'))
  assert.deepEqual(await use.send(CUSTOMER, REF, { ...input(), locale: 'de' as unknown as 'fr' }), {
    ok: false,
    error: 'invalid',
  })
})

void test('the daily purge task also purges the expired GitHub link states', async () => {
  const { purgeCardSuggestions } = await import('../src/modules/decks/composition')
  const statements: string[] = []
  const payload = {
    db: {
      drizzle: {
        execute: (query: { queryChunks?: unknown[] }) => {
          statements.push(JSON.stringify(query.queryChunks ?? query))
          return Promise.resolve({ rows: [] })
        },
      },
    },
  } as never
  const at = new Date('2027-01-10T00:00:00Z')
  const calls: Date[] = []
  const result = await purgeCardSuggestions(payload, at, (_payload, when) => {
    calls.push(when)
    return Promise.resolve(0)
  })
  assert.deepEqual(result, { customers: 0, rows: 0 })
  assert.deepEqual(calls, [at])
  assert.ok(statements.some((s) => s.includes('card_suggestions')))
})
