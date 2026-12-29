import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sql } from '@payloadcms/db-postgres'
import { getPayload } from 'payload'
import config from '../src/payload.config'
import { closeAuth } from '../src/modules/accounts/server'
import { chooseHandle, createDeck } from '../src/modules/decks/server'
import { putBlob } from '../src/modules/decks/adapters/files/blob-store'
import { backfillNoteSearch } from '../src/modules/decks/adapters/payload/note-search-backfill'
import { payloadNoteSearchStore } from '../src/modules/decks/adapters/payload/note-search-store'
import { payloadPublishStore } from '../src/modules/decks/adapters/payload/publish-store'
import { NOTE_SEARCH_LIMIT } from '../src/modules/decks/application/note-search'
import type { NewVersion } from '../src/modules/decks/application/publish'
import { noteIndexOf, notetypesOf } from '../src/modules/decks/domain/note-index'
import { TEST_TAGS } from './support/in-memory-tags'
import { present } from './support/present'

// The note search index on the real database: publishing replaces the edition's rows with its
// latest version's notes, the search folds accents and requires every word, caps its result, and
// the backfill fills an edition recorded before the table existed.
if (!new URL(process.env['DATABASE_URL'] || '').pathname.endsWith('_test'))
  throw new Error('Base isolée _test requise')
const payload = await getPayload({ config })
const store = payloadNoteSearchStore(payload)
const publish = payloadPublishStore(payload)
const run = randomUUID()
const dataDir = await mkdtemp(join(tmpdir(), 'note-search-'))

const deckJson = (notes: Record<string, string>) => ({
  notetypes: [
    {
      id: 'basic',
      name: 'Basic',
      kind: 'standard',
      fields: ['Front', 'Back'],
      templates: [{ name: 'Card 1', front: '{{Front}}', back: '{{Back}}' }],
      css: '.card { color: red }',
    },
    { id: 'unused', name: 'Unused', kind: 'standard', fields: ['A'], templates: [], css: '' },
  ],
  notes: Object.entries(notes).map(([guid, front]) => ({
    guid,
    notetype: 'basic',
    fields: { Front: front, Back: 'réponse' },
    tags: [],
  })),
})
const sha = (text: string) => createHash('sha256').update(text).digest('hex')
const guids = async (edition: number, query: string) =>
  (await store.search(edition, query, NOTE_SEARCH_LIMIT)).map((hit) => hit.guid)

try {
  const customer = await payload.create({
    collection: 'customers',
    data: { authUserId: randomUUID(), email: `note-search-${run.slice(0, 8)}@example.test` },
  })
  await chooseHandle(payload, customer.id, `note-search-${run.slice(0, 8)}`)
  const { deck } = await createDeck(payload, customer.id, 'note-search', TEST_TAGS)
  const version = (
    name: string,
    json: ReturnType<typeof deckJson>,
    expectedLatest: number | null,
  ): NewVersion => ({
    deck: deck.id,
    edition: 'fr',
    version: name,
    summary: {
      name: 'Capitales',
      description: null,
      languages: ['fr'],
      license: null,
      homepage: null,
      notes: json.notes.length,
      size: 0,
      search: 'capitales',
    },
    preview: { notetypes: [], notes: [], media: [], language: 'fr' },
    notes: noteIndexOf(json),
    notetypes: notetypesOf(json, noteIndexOf(json)),
    files: { 'deck.json': { sha256: sha(`${name}-${run}`), size: 10 } },
    deckJsonSha256: sha(`${name}-${run}`),
    contentSha256: sha(`content-${name}-${run}`),
    expectedLatest,
    received: [],
    linked: [],
  })
  const editionOf = async () => {
    const found = await publish.edition(deck.id, 'fr')
    assert.ok(found)
    return found
  }

  // Two versions of one edition: only the second one's notes are found.
  assert.equal(
    await publish.record(
      version('v1', deckJson({ a1: 'Capitale de la France', a2: 'Être' }), null),
    ),
    'created',
  )
  const first = await editionOf()
  assert.deepEqual(await guids(first.id, 'capitale'), ['a1'])
  assert.equal(
    await publish.record(
      version(
        'v2',
        deckJson({ b1: 'Capitale de l’Italie', b2: 'Un chat' }),
        first.latest?.id ?? null,
      ),
    ),
    'created',
  )
  const edition = (await editionOf()).id
  assert.deepEqual(await guids(edition, 'capitale'), ['b1'])
  assert.deepEqual(await guids(edition, 'a1'), [])

  // Accent fold, both ways; every word must match; a wildcard is a character.
  assert.deepEqual(await guids(edition, 'CAPITALE ITALIE'), ['b1'])
  assert.deepEqual(await guids(edition, 'capitale chat'), [])
  assert.deepEqual(await guids(edition, 'reponse'), ['b1', 'b2'])
  assert.deepEqual(await guids(edition, 'répondre%'), [])
  assert.deepEqual(await guids(edition, '%'), [])
  assert.deepEqual(await guids(edition, '   '), [])
  assert.deepEqual(
    (await store.search(edition, 'chat', 20)).map((note) => [note.guid, note.fields[0]?.[1]]),
    [['b2', 'Un chat']],
  )
  assert.deepEqual(await guids(edition + 100000, 'chat'), [])

  // A lone surrogate and a NUL in a field, a template and the css: stored, with U+FFFD.
  const odd = {
    notetypes: [
      {
        id: 'odd',
        name: 'Odd',
        kind: 'standard',
        fields: ['F'],
        templates: [{ name: 'C\ud800', front: '{{F}}', back: '' }],
        css: '.x{}\u0000',
      },
    ],
    notes: [{ guid: 'odd\ud800', notetype: 'odd', fields: { F: 'bad\ud800 end\u0000' } }],
  }
  await store.replace(edition, noteIndexOf(odd), notetypesOf(odd, noteIndexOf(odd)))
  assert.deepEqual(await store.note(edition, 'odd\ud800'), {
    guid: 'odd\ufffd',
    notetype: 'odd',
    fields: [['F', 'bad\ufffd end']],
  })
  assert.equal(present((await store.notetypes(edition, ['odd']))[0]).css, '.x{}')
  // Back to the second version's notes.
  const second = deckJson({ b1: 'Capitale de l’Italie', b2: 'Un chat' })
  await store.replace(edition, noteIndexOf(second), notetypesOf(second, noteIndexOf(second)))

  // The stored note: the latest version's field HTML in the notetype's order, never the first's.
  assert.equal(await store.note(edition, 'a1'), null)
  assert.deepEqual(await store.note(edition, 'b1'), {
    guid: 'b1',
    notetype: 'basic',
    fields: [
      ['Front', 'Capitale de l’Italie'],
      ['Back', 'réponse'],
    ],
  })
  assert.equal(await store.note(edition + 100000, 'b1'), null)
  // The notetypes the notes use, with their templates; only those asked for, only that edition's.
  const types = await store.notetypes(edition, ['basic', 'unused', 'missing'])
  assert.equal(types.length, 1)
  assert.deepEqual(present(types[0]).templates, [
    { name: 'Card 1', front: '{{Front}}', back: '{{Back}}' },
  ])
  assert.equal(present(types[0]).css, '.card { color: red }')
  assert.deepEqual(await store.notetypes(edition, []), [])
  assert.deepEqual(await store.notetypes(edition + 100000, ['basic']), [])

  // 25 matches: 20 returned, by guid.
  const many = Object.fromEntries(
    Array.from({ length: 25 }, (_, i) => [`m${String(i).padStart(2, '0')}`, `Ville numéro ${i}`]),
  )
  const manyDeck = deckJson(many)
  await store.replace(edition, noteIndexOf(manyDeck), notetypesOf(manyDeck, noteIndexOf(manyDeck)))
  const found = await guids(edition, 'ville')
  assert.equal(found.length, NOTE_SEARCH_LIMIT)
  assert.deepEqual(found, Object.keys(many).slice(0, NOTE_SEARCH_LIMIT))

  // The backfill: an edition recorded before the table existed has no rows.
  const json = deckJson({ c1: 'Capitale du Japon', c2: 'Être ou ne pas être' })
  const text = JSON.stringify(json)
  const blobSource = join(dataDir, 'source.json')
  await writeFile(blobSource, text)
  const blob = await putBlob(dataDir, blobSource)
  const old = await payload.create({
    collection: 'editions',
    data: { deck: deck.id, code: 'en' },
  })
  const oldVersion = await payload.create({
    collection: 'versions',
    data: {
      edition: old.id,
      version: 'v1',
      receivedAt: new Date().toISOString(),
      summary: { name: 'Old', languages: ['en'], notes: 2, size: 10 },
      files: { 'deck.json': { sha256: blob.sha256, size: blob.size } },
      deckJsonSha256: blob.sha256,
    },
  })
  await payload.update({
    collection: 'editions',
    id: old.id,
    data: { latestVersion: oldVersion.id },
  })
  await payload.db.drizzle.execute(sql`DELETE FROM decks_note_search WHERE edition = ${old.id}`)
  assert.deepEqual(await guids(old.id, 'japon'), [])
  const deps = { dataDir, slot: () => Promise.resolve(() => undefined), exclusiveBytes: 1_000_000 }
  const counts = await backfillNoteSearch(payload, deps)
  assert.ok(counts.editions >= 1 && counts.notes >= 2, JSON.stringify(counts))
  assert.deepEqual(await guids(old.id, 'japon'), ['c1'])
  assert.deepEqual(await guids(old.id, 'etre'), ['c2'])
  assert.equal(present(await store.note(old.id, 'c1')).fields[0]?.[1], 'Capitale du Japon')
  assert.equal((await store.notetypes(old.id, ['basic'])).length, 1)
  // Editions that have rows are left alone: a second run fills nothing.
  assert.equal((await backfillNoteSearch(payload, deps)).editions, 0)
  // A busy publish capacity stops the job (its retry carries on).
  await payload.db.drizzle.execute(sql`DELETE FROM decks_note_search WHERE edition = ${old.id}`)
  await assert.rejects(
    backfillNoteSearch(payload, { ...deps, slot: () => Promise.resolve(null) }),
    /busy/,
  )
  // A large deck.json takes both slots.
  const weights: number[] = []
  await backfillNoteSearch(payload, {
    ...deps,
    exclusiveBytes: 1,
    slot: (weight) => {
      weights.push(weight)
      return Promise.resolve(() => undefined)
    },
  })
  assert.ok(weights.includes(2), 'exclusive weight')

  // The rows go with their edition.
  // Its versions first (versions.edition_id is not null), then the edition.
  await payload.db.drizzle.execute(sql`DELETE FROM versions WHERE edition_id = ${old.id}`)
  await payload.db.drizzle.execute(sql`DELETE FROM editions WHERE id = ${old.id}`)
  const left = await payload.db.drizzle.execute(
    sql`SELECT count(*)::int AS n FROM decks_note_search WHERE edition = ${old.id}`,
  )
  assert.equal(left.rows[0]?.['n'], 0)
  const leftTypes = await payload.db.drizzle.execute(
    sql`SELECT count(*)::int AS n FROM decks_note_search_notetypes WHERE edition = ${old.id}`,
  )
  assert.equal(leftTypes.rows[0]?.['n'], 0)
  console.log('decks.note-search.integration: ok')
} finally {
  await rm(dataDir, { recursive: true, force: true })
  await closeAuth()
  await payload.destroy()
}
process.exit(0)
