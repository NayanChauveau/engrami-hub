import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Payload } from 'payload'
import { backfillNoteSearch } from '../src/modules/decks/adapters/payload/note-search-backfill'
import {
  payloadNoteSearchStore,
  queryPatterns,
} from '../src/modules/decks/adapters/payload/note-search-store'
import { payloadSuggestionReportsStore } from '../src/modules/decks/adapters/payload/suggestion-reports-store'
import { suggestionReportNotifier } from '../src/modules/decks/adapters/email/suggestion-report-notice'
import { previewNoteCard } from '../src/modules/decks/application/note-preview'
import { fakeDrizzle } from './support/fake-drizzle'
import { present } from './support/present'

// The adapters of « Suggest a fix » that can be checked without a database: a drizzle handle that
// answers with the rows it is given and keeps the statements it received. The SQL itself runs
// against PostgreSQL in tests/decks.card-suggestions.integration.ts and the note search one.

/** The next answers of a fake drizzle handle. */
const fakeDb = fakeDrizzle

const reportRow = {
  id: '12',
  deck: 4,
  field: 'Back',
  issue_url: 'https://github.com/ada/capitales/issues/9',
  created_at: '2026-12-01T10:00:00Z',
  reported_at: new Date('2026-12-02T10:00:00Z'),
  report_note: 'abusif',
  customer: '7',
  count: '3',
  handle: 'ada',
  deck_slug: 'demo-deck',
  name: 'Capitales',
}

void test('the open reports: the deck with its public address, the account and its count', async () => {
  const { payload } = fakeDb([
    reportRow,
    { ...reportRow, id: 'x' },
    { ...reportRow, id: 13, handle: null, name: null, issue_url: null, customer: null, count: 0 },
  ])
  const open = await payloadSuggestionReportsStore(payload).open()
  assert.equal(open.length, 2)
  assert.deepEqual(open[0], {
    id: 12,
    deck: 4,
    path: { handle: 'ada', deckId: 'demo-deck' },
    deckName: 'Capitales',
    field: 'Back',
    issueUrl: 'https://github.com/ada/capitales/issues/9',
    createdAt: new Date('2026-12-01T10:00:00Z'),
    reportedAt: new Date('2026-12-02T10:00:00Z'),
    note: 'abusif',
    customer: 7,
    count: 3,
  })
  // An author gone: no public address, the deck is named by its id, and no account to block.
  assert.equal(present(open[1]).path, null)
  assert.equal(present(open[1]).deckName, 'demo-deck')
  assert.equal(present(open[1]).customer, null)
})

void test('one report, by the token page or by id: found, or null', async () => {
  const found = fakeDb([reportRow], [reportRow], [reportRow])
  const store = payloadSuggestionReportsStore(found.payload)
  assert.deepEqual(await store.view(12, 'hash'), {
    deckName: 'Capitales',
    field: 'Back',
    issueUrl: 'https://github.com/ada/capitales/issues/9',
  })
  assert.equal(present(await store.openOne(12)).id, 12)
  assert.equal(present(await store.one(12)).customer, 7)
  assert.equal(found.statements.length, 3)

  const none = payloadSuggestionReportsStore(fakeDb().payload)
  assert.equal(await none.view(12, 'hash'), null)
  assert.equal(await none.openOne(12), null)
  assert.equal(await none.one(12), null)
})

void test('the note search: a query becomes one escaped pattern per folded word, at most ten', () => {
  assert.deepEqual(queryPatterns('Capitale de FRANCE'), ['%capitale%', '%de%', '%france%'])
  assert.deepEqual(queryPatterns('100%_x'), ['%100\\%\\_x%'])
  assert.deepEqual(queryPatterns('   '), [])
  assert.equal(queryPatterns('a b c d e f g h i j k l').length, 10)
})

void test('the note search reads: hits, a stored note, its notetypes; empty queries ask nothing', async () => {
  const { payload, statements } = fakeDb(
    [{ guid: 'g1', notetype: 'basic', fields: [['Front', 'Capitale de la France']] }],
    [
      {
        guid: 'g1',
        notetype: 'basic',
        fields: [['Front', 'F'], ['Back', 'B'], ['bad'], [1, 2], 'x'],
      },
    ],
    [],
    [
      {
        notetype: {
          id: 'basic',
          name: 'Basic',
          kind: 'standard',
          fields: ['Front', 'Back'],
          templates: [],
          css: '',
        },
      },
      { notetype: 3 },
    ],
  )
  const store = payloadNoteSearchStore(payload)
  assert.deepEqual(await store.search(1, 'france', 10), [
    { guid: 'g1', notetype: 'basic', fields: [['Front', 'Capitale de la France']] },
  ])
  assert.deepEqual(await store.search(1, '   ', 10), [])
  assert.deepEqual(await store.note(1, 'g1'), {
    guid: 'g1',
    notetype: 'basic',
    fields: [
      ['Front', 'F'],
      ['Back', 'B'],
    ],
  })
  assert.equal(await store.note(1, 'nope'), null)
  assert.deepEqual(await store.notetypes(1, []), [])
  assert.deepEqual(
    (await store.notetypes(1, ['basic'])).map((notetype) => notetype.name),
    ['Basic'],
  )
  assert.equal(statements.length, 4)
})

void test('replacing an edition deletes its notes and notetypes, then writes them in batches', async () => {
  const { payload, statements } = fakeDb()
  const notes = Array.from({ length: 501 }, (_, index) => ({
    guid: `g${String(index)}`,
    notetype: 'basic',
    label: 'l',
    fields: [{ name: 'Front', text: 'x', html: 'x' }],
  }))
  await payloadNoteSearchStore(payload).replace(3, notes, [
    { id: 'basic', name: 'Basic', fields: ['Front'], templates: [], css: '' },
  ] as never)
  // Two deletes, the notetypes, two batches of notes (500 + 1).
  assert.equal(statements.length, 5)
  const empty = fakeDb()
  await payloadNoteSearchStore(empty.payload).replace(3, [], [])
  assert.equal(empty.statements.length, 2)
})

void test('the backfill: busy slots fail the job, an unreadable blob is skipped, a readable one indexed', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'backfill-'))
  try {
    const sha256 = 'ab'.repeat(32)
    const edition = { edition: 5, version: 9, sha256, bytes: '100' }
    const deps = (slot: () => Promise<(() => void) | null>) => ({
      dataDir,
      slot,
      exclusiveBytes: 50,
      log: () => undefined,
    })
    let released = 0
    const granted = () => {
      return Promise.resolve(() => void (released += 1))
    }

    await assert.rejects(
      backfillNoteSearch(
        fakeDb([edition]).payload,
        deps(() => Promise.resolve(null)),
      ),
      /slots busy/,
    )

    const missing = await backfillNoteSearch(fakeDb([edition], []).payload, deps(granted))
    assert.deepEqual(missing, { editions: 0, notes: 0, skipped: 1 })
    assert.equal(released, 1)

    await mkdir(join(dataDir, 'blobs', 'ab'), { recursive: true })
    await writeFile(
      join(dataDir, 'blobs', 'ab', sha256),
      JSON.stringify({
        notetypes: [{ id: 'basic', name: 'Basic', fields: ['Front', 'Back'] }],
        notes: [{ guid: 'g1', notetype: 'basic', fields: { Front: 'Q', Back: 'A' } }],
      }),
    )
    const indexed = fakeDb([edition], [{ latest: 9 }], [], [], [])
    assert.deepEqual(await backfillNoteSearch(indexed.payload, deps(granted)), {
      editions: 1,
      notes: 1,
      skipped: 0,
    })
    // The latest version moved on meanwhile: left to the publish that moved it.
    const moved = fakeDb([edition], [{ latest: 10 }])
    assert.deepEqual(await backfillNoteSearch(moved.payload, deps(granted)), {
      editions: 0,
      notes: 0,
      skipped: 0,
    })
  } finally {
    await rm(dataDir, { recursive: true, force: true })
  }
})

void test('the editor is told of a report once, and a failure never reaches the report', async () => {
  const journal: { to: string; subject: string; text: string | null }[] = []
  const payload = (team: unknown) =>
    ({
      findGlobal: () => Promise.resolve({ teamEmail: team }),
      config: {
        serverURL: 'https://hub.test',
        routes: { admin: '/admin' },
        custom: {
          site: {
            extensions: {
              'email-journal': [
                {
                  record: (_payload: unknown, email: (typeof journal)[number]) => {
                    journal.push(email)
                    return Promise.resolve()
                  },
                },
              ],
            },
          },
        },
      },
    }) as unknown as Payload
  const facts = () =>
    Promise.resolve({
      count: 2,
      deck: { handle: 'ada', deckId: 'demo-deck' },
      deckName: 'Capitales',
      issueUrl: null,
    })
  const mode = process.env['EMAIL_MODE']
  delete process.env['EMAIL_MODE']
  try {
    await suggestionReportNotifier(payload('team@hub.test'), facts)({ id: 12, deck: 4 })
    assert.equal(journal.length, 1)
    assert.equal(present(journal[0]).to, 'team@hub.test')
    assert.match(present(journal[0]).text ?? '', /n° 12/)
    assert.match(present(journal[0]).text ?? '', /https:\/\/hub\.test\/admin/)

    // No team address, or a suggestion that is gone: nothing sent.
    await suggestionReportNotifier(payload(''), facts)({ id: 12, deck: 4 })
    await suggestionReportNotifier(payload('team@hub.test'), () => Promise.resolve(null))({
      id: 12,
      deck: 4,
    })
    assert.equal(journal.length, 1)

    // The facts cannot be read: logged, never thrown.
    await suggestionReportNotifier(payload('team@hub.test'), () =>
      Promise.reject(new Error('database down')),
    )({ id: 12, deck: 4 })
    assert.equal(journal.length, 1)
  } finally {
    if (mode !== undefined) process.env['EMAIL_MODE'] = mode
  }
})

void test("the note preview's media are the edition's, by name; a blank name stays blank", () => {
  const seen: string[] = []
  const result = previewNoteCard(
    {
      origin: 'https://hub.test///',
      renderCard: (input) => {
        seen.push(input.media('a b.png'), input.media(''), input.mediaBase)
        return { html: '<p>x</p>', csp: 'default-src none' }
      },
    },
    {
      notetype: { id: 'basic', name: 'Basique', fields: ['Front'], templates: [], css: '' },
      note: { guid: 'g', notetype: 'basic', fields: { Front: 'x' } },
    } as never,
    {
      handle: 'ada',
      deckId: 'demo-deck',
      edition: 'capitales',
      side: 'front',
      labels: { lang: 'fr', image: 'i', audio: 'a', video: 'v' },
    },
  )
  assert.equal(result.kind, 'card')
  assert.match(seen[0] ?? '', /^https:\/\/hub\.test\/d\/ada\/demo-deck\/capitales\/media\/a/)
  assert.equal(seen[1], '')
  assert.equal(seen[2], 'https://hub.test/d/ada/demo-deck/capitales/media/')
})
