import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { test } from 'node:test'
import {
  createDeck,
  regenerateToken,
  chooseHandle,
  type PublisherDeps,
} from '../src/modules/decks/application/decks'
import {
  EXCLUSIVE_DECK_JSON_BYTES,
  publishEdition,
  type EditionWorkspace,
  type FileMap,
  type NotetypeChange,
  type PublishDeps,
  type PublishIssue,
  type PublishStore,
} from '../src/modules/decks/application/publish'
import type { HoldingsStore } from '../src/modules/decks/application/ports'
import type { MediaRef } from '../src/modules/decks/domain/media'
import { contentText } from '../src/modules/decks/domain/content'
import type { Provenance } from '../src/modules/decks/domain/trusted-publishing'
import { newPublishToken, SESSION_TOKEN_PREFIX } from '../src/modules/decks/domain/token'
import { isEditionCode } from '../src/modules/decks/domain/edition'
import {
  MAX_AUTHOR_STORED_BYTES,
  MAX_PENDING_DECK_VERSIONS,
} from '../src/modules/decks/domain/quotas'
import { windowRateLimiter } from '../src/modules/decks/adapters/http/rate-limit'
import { semaphore } from '../src/modules/decks/adapters/http/semaphore'
import { inMemoryDecksStore } from './support/in-memory-decks'
import { inMemoryGithubLinks } from './support/in-memory-github-links'
import { inMemoryPublishSessions } from './support/in-memory-publish-sessions'
import { present } from './support/present'
import { TEST_TAGS, taggingDeps } from './support/in-memory-tags'

const random = (n: number) => new Uint8Array(randomBytes(n))
const hash = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')
const sha = (text: string) => hash(text)

const deckJson = (over: Record<string, unknown> = {}) => ({
  format: 'engrami/1',
  deck: {
    id: 'verbs',
    edition: 'en',
    name: 'Verbs',
    language: ['en'],
    version: '2026-11-26-abc1234',
    description: 'Irregular verbs',
    license: 'CC-BY-4.0',
    homepage: 'https://example.test/verbs',
    ...over,
  },
  notetypes: [],
  notes: [{}, {}, {}],
  media: [],
})

/** A version whose content differs from the others' (it is not `unchanged`). */
const release = (version: string, over: Record<string, unknown> = {}) =>
  deckJson({ version, description: `Irregular verbs (${version})`, ...over })

/** One upload's scripted outcomes; every call is recorded. */
interface Script {
  receive?: 'ok' | 'too_large' | 'too_slow'
  unpack?: PublishIssue[]
  /** Size of the unpacked deck.json (small by default). */
  deckBytes?: number
  check?: PublishIssue[]
  deck?: unknown
  files?: FileMap
  /** Paths of `files` the archive omits: `materialize` links them when the author holds them. */
  absent?: string[]
  /** Paths of `absent` whose blob file is gone: reported, and their sha256s passed to `forget`. */
  goneBlobs?: string[]
  compat?: NotetypeChange[]
}
const DECK_ONLY: FileMap = { 'deck.json': { sha256: sha('a'), size: 10 } }
function fakeWorkspace(script: Script) {
  const calls: string[] = []
  /** The paths `keep` stored, one list per call. */
  const kept: string[][] = []
  const all = () => script.files ?? DECK_ONLY
  const absent = new Set(script.absent ?? [])
  const received = () =>
    Object.fromEntries(Object.entries(all()).filter(([path]) => !absent.has(path)))
  const workspace: EditionWorkspace = {
    receive: async () => {
      calls.push('receive')
      return script.receive ?? 'ok'
    },
    unpack: async (edition) => {
      calls.push(`unpack:${edition}`)
      return script.unpack ?? []
    },
    deckJsonBytes: () => script.deckBytes ?? 1000,
    materialize: async (held, forget) => {
      calls.push('materialize')
      if (!absent.size) return []
      const paths = [...absent]
      const sha256Of = (path: string) => present(all()[path]).sha256
      const found = await held([...new Set(paths.map(sha256Of))])
      const gone = (script.goneBlobs ?? []).filter((path) => found.has(sha256Of(path)))
      if (gone.length) await forget(gone.map(sha256Of))
      return paths
        .filter((path) => !found.has(sha256Of(path)) || gone.includes(path))
        .map((path) => ({ where: path, message: `${path} must be uploaded first.` }))
    },
    check: async () => {
      calls.push('check')
      return script.check ?? []
    },
    deckJson: async () => {
      calls.push('deckJson')
      return script.deck ?? deckJson()
    },
    files: async () => {
      calls.push('files')
      return all()
    },
    received: async () => {
      calls.push('received')
      return received()
    },
    compat: async (previous) => {
      calls.push(`compat:${previous}`)
      return script.compat ?? []
    },
    keep: async () => {
      calls.push('keep')
      kept.push(Object.keys(received()))
    },
    dispose: async () => {
      calls.push('dispose')
    },
  }
  return { workspace, calls, kept }
}

type NewVersionInput = Parameters<PublishStore['record']>[0]

interface Stored {
  edition: number
  version: string
  deckJsonSha256: string
  files: FileMap
  /** The content fingerprint (domain/content.ts); absent on versions recorded before it. */
  contentSha256?: string | null
  /** The provenance of a verified publish, when it has one. */
  source?: Provenance
}
function inMemoryPublishStore() {
  const editions: { id: number; deck: number; code: string; latest: number | null }[] = []
  const versions: (Stored & {
    id: number
    summary: unknown
    preview?: unknown
    notes?: unknown
    notetypes?: { id: string }[]
  })[] = []
  /** The `expectedLatest` of every successful `record`. */
  const records: (number | null)[] = []
  /** Set to simulate a concurrent publish that wins the unique index before `record`. */
  let racer: Omit<Stored, 'edition'> | null = null
  /**
   * Versions other publishes record (and make latest) just before the next `record` calls, one per
   * call: another version of the edition committed between step 9 and step 10.
   */
  const interleaved: Omit<Stored, 'edition'>[] = []
  /** The author's holdings (one author in these tests): sha256 → size. */
  const holdings = new Map<string, number>()
  /** The sha256s of every `held` query. */
  const heldQueries: string[][] = []
  const forgotten: { author: number; sha256s: string[] }[] = []
  /** Every `record` input, refused or not. */
  const recordInputs: NewVersionInput[] = []
  /** The version ids of every `attachSource` call. */
  const attachCalls: number[] = []
  /** Set to make the next `record` find a linked holding gone (removed by the collection). */
  let holdingGone = false
  /** Called first by every `record` (the test logs it among the workspace calls). */
  let onRecord: () => void = () => undefined
  const push = (edition: { id: number; latest: number | null }, value: Omit<Stored, 'edition'>) => {
    const id = versions.length + 1
    versions.push({ ...value, id, edition: edition.id, summary: {} })
    return id
  }
  const ensureEdition = (deck: number, code: string) => {
    let edition = editions.find((e) => e.deck === deck && e.code === code)
    if (!edition) {
      edition = { id: editions.length + 1, deck, code, latest: null }
      editions.push(edition)
    }
    return edition
  }
  const store: PublishStore = {
    edition: async (deck, code) => {
      const edition = editions.find((e) => e.deck === deck && e.code === code)
      if (!edition) return null
      const latest = versions.find((v) => v.id === edition.latest)
      return {
        id: edition.id,
        latest: latest
          ? {
              id: latest.id,
              version: latest.version,
              deckJsonSha256: latest.deckJsonSha256,
              contentSha256: latest.contentSha256 ?? null,
              hasSource: latest.source !== undefined,
            }
          : null,
      }
    },
    attachSource: async (version, source) => {
      attachCalls.push(version)
      const found = versions.find((v) => v.id === version)
      if (!found || found.source) return false
      found.source = source
      return true
    },
    version: async (edition, version) => {
      const found = versions.find((v) => v.edition === edition && v.version === version)
      return found
        ? {
            id: found.id,
            version: found.version,
            deckJsonSha256: found.deckJsonSha256,
            files: found.files,
            hasSource: found.source !== undefined,
          }
        : null
    },
    record: async (input) => {
      onRecord()
      recordInputs.push(input)
      if (holdingGone || input.linked.some((sha256) => !holdings.has(sha256))) {
        holdingGone = false
        return 'holding_gone'
      }
      const edition = ensureEdition(input.deck, input.edition)
      if (racer) {
        push(edition, racer)
        racer = null
      }
      const other = interleaved.shift()
      if (other) edition.latest = push(edition, other)
      if (versions.some((v) => v.edition === edition.id && v.version === input.version))
        return 'exists'
      if (edition.latest !== input.expectedLatest) return 'stale'
      records.push(input.expectedLatest)
      const id = versions.length + 1
      versions.push({
        id,
        edition: edition.id,
        version: input.version,
        deckJsonSha256: input.deckJsonSha256,
        contentSha256: input.contentSha256,
        ...(input.source ? { source: input.source } : {}),
        files: input.files,
        summary: input.summary,
        preview: input.preview,
        notes: input.notes,
        notetypes: input.notetypes,
      })
      edition.latest = id
      for (const file of input.received) holdings.set(file.sha256, file.size)
      return 'created'
    },
    versionCount: async (deck) =>
      versions.filter((v) => editions.find((e) => e.id === v.edition)?.deck === deck).length,
    // One author in these tests: each held sha256 counts once.
    authorHeldBytes: async () => [...holdings.values()].reduce((sum, size) => sum + size, 0),
    unheldBytes: async (_deck, files) => {
      const unheld = new Map<string, number>()
      for (const file of Object.values(files))
        if (!holdings.has(file.sha256)) unheld.set(file.sha256, file.size)
      return [...unheld.values()].reduce((sum, size) => sum + size, 0)
    },
  }
  const holdingsStore: HoldingsStore = {
    held: async (_author, sha256s) => {
      heldQueries.push([...sha256s])
      return new Set(sha256s.filter((sha256) => holdings.has(sha256)))
    },
    heldBytes: async () => [...holdings.values()].reduce((sum, size) => sum + size, 0),
    addUnreferenced: async (_author, files) => {
      let added = 0
      for (const file of files)
        if (!holdings.has(file.sha256)) {
          holdings.set(file.sha256, file.size)
          added++
        }
      return added
    },
    forget: async (author, sha256s) => {
      forgotten.push({ author, sha256s: [...sha256s] })
      for (const sha256 of sha256s) holdings.delete(sha256)
    },
  }
  return {
    store,
    holdings: holdingsStore,
    forgotten,
    heldQueries,
    recordInputs,
    attachCalls,
    /** The author already holds this file (sent ahead, or by another of their decks). */
    hold: (file: MediaRef) => {
      holdings.set(file.sha256, file.size)
    },
    /** The author's other decks already hold this many bytes. */
    useBytes: (bytes: number) => {
      holdings.set(sha('other decks'), bytes)
    },
    loseHoldingOnNextRecord: () => {
      holdingGone = true
    },
    onRecord: (hook: () => void) => {
      onRecord = hook
    },
    editions,
    versions,
    records,
    race: (value: Omit<Stored, 'edition'>) => {
      racer = value
    },
    interleave: (...values: Omit<Stored, 'edition'>[]) => {
      interleaved.push(...values)
    },
  }
}

/** The repository a verified publish comes from, and the provenance its session carries. */
const REPO_ID = 555
const provenance = (commit: string): Provenance => ({
  repositoryId: REPO_ID,
  repository: 'octo-author/verbs-deck',
  private: false,
  sha: commit.repeat(40).slice(0, 40),
  ref: 'refs/heads/main',
  workflowRef: 'octo-author/verbs-deck/.github/workflows/deck.yml@refs/heads/main',
  runUrl: 'https://github.com/octo-author/verbs-deck/actions/runs/777/attempts/1',
})
const SOURCE = provenance('a')
const SESSION_MS = 60 * 60 * 1000

async function setup() {
  const decksStore = inMemoryDecksStore()
  let now = new Date('2026-11-26T10:00:00Z')
  const upserts: number[] = []
  const sessions = inMemoryPublishSessions()
  const links = inMemoryGithubLinks()
  const decks: PublisherDeps = {
    sessions,
    links,
    store: decksStore,
    ...taggingDeps(),
    index: {
      upsertDeck: async (id) => {
        upserts.push(id)
      },
    },
    random,
    hash,
    clock: () => now,
  }
  await chooseHandle(decks, 1, 'alice')
  const { deck } = await createDeck(decks, 1, 'verbs', TEST_TAGS)
  const token = await regenerateToken(decks, 1, 'verbs')
  const publish = inMemoryPublishStore()
  /** Links the deck to a repository (publishing on by default), as the author space does. */
  const linkRepository = (repositoryId = REPO_ID) =>
    links.save({
      deck: deck.id,
      installation: 9,
      repositoryId,
      owner: 'octo-author',
      name: 'verbs-deck',
      ownerId: 1000,
      defaultBranch: 'main',
      private: false,
      linkedBy: 1,
      at: now,
    })
  let jtis = 0
  /** An `ens_` token, as a verified exchange opens one: the deck linked, the session saved. */
  const session = async (source: Provenance = SOURCE) => {
    if (!(await links.forDeck(deck.id))) await linkRepository()
    const opened = newPublishToken(random, hash, SESSION_TOKEN_PREFIX)
    await sessions.create({
      deck: deck.id,
      tokenHash: opened.hash,
      jti: `jti-${String(++jtis)}`,
      expiresAt: new Date(now.getTime() + SESSION_MS),
      source,
    })
    return opened.token
  }
  let limited: number | null = null
  let slotFree = true
  let heavySlotFree = true
  const slots = { taken: 0, released: 0, weights: [] as number[] }
  const deps = (script: Script) => {
    const fake = fakeWorkspace(script)
    publish.onRecord(() => {
      fake.calls.push('record')
    })
    const value: PublishDeps<string> = {
      decks,
      store: publish.store,
      holdings: publish.holdings,
      // An identity that shows, in the calls, what runs inside it.
      blobWindow: async (fn) => {
        fake.calls.push('window(')
        try {
          return await fn()
        } finally {
          fake.calls.push(')window')
        }
      },
      workspace: () => fake.workspace,
      rateLimit: () => limited,
      slot: async (weight = 1) => {
        if (!slotFree) return null
        // The slot the request takes second (weight 2) may be refused on its own.
        if (weight === 2 && !heavySlotFree) return null
        slots.taken++
        slots.weights.push(weight)
        return () => {
          slots.released++
        }
      },
      busyRetryAfter: 30,
      clock: () => now,
    }
    return { deps: value, calls: fake.calls, kept: fake.kept }
  }
  return {
    deck,
    token,
    upserts,
    decksStore,
    publish,
    deps,
    limit: (seconds: number | null) => {
      limited = seconds
    },
    slots,
    busy: () => {
      slotFree = false
    },
    busyForHeavy: () => {
      heavySlotFree = false
    },
    lastUse: async () => (await decksStore.deckByTokenHash(hash(token)))?.tokenLastUsedAt ?? null,
    tick: () => {
      now = new Date(now.getTime() + 1000)
    },
    later: (ms: number) => {
      now = new Date(now.getTime() + ms)
    },
    links,
    linkRepository,
    session,
    setStatus: async (status: 'approved' | 'hidden') => {
      const stored = (decksStore.dump() as { decks: { id: number; status: string }[] }).decks
      const found = stored.find((d) => d.id === deck.id)
      if (found) found.status = status
    },
  }
}

const run = (deps: PublishDeps<string>, token: string, edition = 'en') =>
  publishEdition(deps, { token, edition, archive: 'body' })

void test('edition codes follow the format rule, bounded for a URL segment', () => {
  for (const code of ['en', 'fr', 'bilingual', 'n2', 'x'.repeat(100), 'a.b', 'été'])
    assert.ok(isEditionCode(code), code)
  for (const code of ['', '.', '..', 'a/b', 'a\\b', 'x'.repeat(101), 'a\0b', 'a\nb'])
    assert.ok(!isEditionCode(code), JSON.stringify(code))
})

void test('a valid new version of a pending deck is pending review and stored', async () => {
  const ctx = await setup()
  const { deps, calls } = ctx.deps({})
  const result = await run(deps, ctx.token)
  assert.equal(result.httpStatus, 200)
  assert.deepEqual(result.body, {
    status: 'pending_review',
    version: '2026-11-26-abc1234',
    notes: 3,
    warnings: [],
    errors: [],
  })
  assert.deepEqual(calls, [
    'receive',
    'unpack:en',
    'materialize',
    'check',
    'deckJson',
    'files',
    'received',
    'window(',
    'keep',
    'record',
    ')window',
    'dispose',
  ])
  const version = present(ctx.publish.versions[0])
  assert.equal(version.version, '2026-11-26-abc1234')
  assert.deepEqual(version.summary, {
    name: 'Verbs',
    description: 'Irregular verbs',
    languages: ['en'],
    license: 'CC-BY-4.0',
    homepage: 'https://example.test/verbs',
    notes: 3,
    size: 10,
    // Folded for the catalogue search (no case, no accents).
    search: 'verbs\nirregular verbs',
  })
  // The deck page's preview, computed once from deck.json (domain/preview.ts).
  assert.deepEqual(version.preview, { notetypes: [], notes: [], media: [], language: 'en' })
  assert.deepEqual(version.notes, [])
  assert.equal(ctx.publish.editions[0]?.latest, version.id)
})

void test('the stored version carries the preview notes and the accent-free search text', async () => {
  const ctx = await setup()
  const deck = {
    ...deckJson({ name: 'Être et Avoir', description: 'Les verbes ÉLÉMENTAIRES' }),
    notetypes: [
      {
        id: 'basic',
        name: 'Basic',
        kind: 'standard',
        fields: ['Front', 'Back'],
        templates: [{ name: 'Card 1', front: '{{Front}}', back: '{{Back}}' }],
        css: '',
      },
    ],
    notes: [
      {
        guid: 'g1',
        notetype: 'basic',
        deck: '',
        fields: { Front: '<img src="a.png">', Back: 'b' },
        tags: [],
      },
    ],
    media: [{ filename: 'a.png', sha256: sha('x'), size: 1 }],
  }
  const result = await run(ctx.deps({ deck }).deps, ctx.token)
  assert.equal(result.httpStatus, 200)
  const version = present(ctx.publish.versions[0])
  assert.equal(
    Reflect.get(Object(version.summary), 'search'),
    'etre et avoir\nles verbes elementaires',
  )
  assert.deepEqual(Reflect.get(Object(version.preview), 'media'), ['a.png'])
  assert.equal((Reflect.get(Object(version.preview), 'notes') as unknown[]).length, 1)
  // The notes of the version's search index, from the same deck.json.
  assert.deepEqual(version.notes, [
    {
      guid: 'g1',
      notetype: 'basic',
      label: '[image: a.png]',
      fields: [
        { name: 'Front', text: '', html: '<img src="a.png">' },
        { name: 'Back', text: 'b', html: 'b' },
      ],
    },
  ])
  assert.deepEqual(
    version.notetypes?.map((type) => type.id),
    ['basic'],
  )
})

void test('an approved deck is published at once', async () => {
  const ctx = await setup()
  await ctx.setStatus('approved')
  const result = await run(ctx.deps({}).deps, ctx.token)
  assert.equal(result.httpStatus, 200)
  assert.equal(result.body.status, 'published')
})

void test('a wrong, malformed or revoked token is 401, before anything is read', async () => {
  const ctx = await setup()
  for (const token of ['', 'nope', `enk_${'A'.repeat(43)}`]) {
    const { deps, calls } = ctx.deps({})
    const result = await run(deps, token)
    assert.equal(result.httpStatus, 401, token)
    assert.equal(result.body.status, 'rejected')
    assert.equal(result.body.errors.length, 1)
    assert.deepEqual(calls, [])
  }
})

void test('a hidden deck is 410, before the body is read', async () => {
  const ctx = await setup()
  await ctx.setStatus('hidden')
  const { deps, calls } = ctx.deps({})
  const result = await run(deps, ctx.token)
  assert.equal(result.httpStatus, 410)
  assert.deepEqual(calls, [])
})

void test('the rate limit answers 429 with the delay, before the body is read', async () => {
  const ctx = await setup()
  ctx.limit(42)
  const { deps, calls } = ctx.deps({})
  const result = await run(deps, ctx.token)
  assert.equal(result.httpStatus, 429)
  assert.equal(result.retryAfter, 42)
  assert.deepEqual(calls, [])
})

void test('an edition the format refuses in the URL is 422, the body is not read', async () => {
  const ctx = await setup()
  const { deps, calls } = ctx.deps({})
  const result = await run(deps, ctx.token, '..')
  assert.equal(result.httpStatus, 422)
  assert.deepEqual(calls, [])
})

void test('each refusal stops at its step and the workspace is always disposed', async () => {
  const issue = { where: 'archive', message: 'bad' }
  const cases: [Script, number, string][] = [
    [{ receive: 'too_large' }, 413, 'receive'],
    [{ unpack: [issue] }, 422, 'unpack:en'],
    [{ check: [issue, { where: 'notes[0]', message: 'missing' }] }, 422, 'check'],
    [{ deck: deckJson({ id: 'nouns' }) }, 409, 'deckJson'],
    [{ deck: deckJson({ edition: 'fr' }) }, 409, 'deckJson'],
    [{ deck: deckJson({ version: 'dev' }) }, 422, 'deckJson'],
  ]
  for (const [script, status, last] of cases) {
    const ctx = await setup()
    const { deps, calls } = ctx.deps(script)
    const result = await run(deps, ctx.token)
    assert.equal(result.httpStatus, status, JSON.stringify(script))
    assert.equal(result.body.status, 'rejected')
    assert.ok(result.body.errors.length > 0)
    assert.equal(calls.at(-2), last, JSON.stringify(calls))
    assert.equal(calls.at(-1), 'dispose')
    assert.equal(ctx.publish.versions.length, 0)
  }
  // The checker's errors are returned one by one.
  const ctx = await setup()
  const detailed = await run(
    ctx.deps({ check: [issue, { where: 'notes[0]', message: 'missing' }] }).deps,
    ctx.token,
  )
  assert.deepEqual(detailed.body.errors, [issue, { where: 'notes[0]', message: 'missing' }])
})

void test('a failing step still disposes of the workspace', async () => {
  const ctx = await setup()
  const { deps, calls } = ctx.deps({})
  const broken: PublishDeps<string> = {
    ...deps,
    workspace: (archive) => ({
      ...deps.workspace(archive),
      check: async () => {
        throw new Error('python missing')
      },
    }),
  }
  await assert.rejects(run(broken, ctx.token), /python missing/)
  assert.equal(calls.at(-1), 'dispose')
})

void test('the same version: same content is already published, other content 409', async () => {
  const ctx = await setup()
  const files = { 'deck.json': { sha256: sha('a'), size: 10 } }
  assert.equal((await run(ctx.deps({ files }).deps, ctx.token)).httpStatus, 200)
  // Even after approval and with the deck pending again elsewhere: idempotent.
  const again = ctx.deps({ files })
  const same = await run(again.deps, ctx.token)
  assert.equal(same.httpStatus, 200)
  assert.equal(same.body.status, 'already_published')
  assert.equal(same.body.version, '2026-11-26-abc1234')
  assert.equal(same.body.notes, 3)
  assert.ok(!again.calls.includes('keep'))
  assert.equal(ctx.publish.versions.length, 1)
  // A media file more, or a different deck.json: refused.
  for (const other of [
    { ...files, 'media/a.png': { sha256: sha('m'), size: 1 } },
    { 'deck.json': { sha256: sha('b'), size: 10 } },
  ]) {
    const result = await run(ctx.deps({ files: other }).deps, ctx.token)
    assert.equal(result.httpStatus, 409)
    assert.match(result.body.errors[0]?.message ?? '', /already exists with different content/)
  }
  assert.equal(ctx.publish.versions.length, 1)
})

void test('notetype changes: breaking is 409, appended fields a warning', async () => {
  const ctx = await setup()
  await run(ctx.deps({}).deps, ctx.token)
  const first = ctx.publish.versions[0]
  const breaking = ctx.deps({
    deck: release('v2'),
    compat: [
      { notetype: 'basic', kind: 'breaking', detail: 'a field was removed, renamed or reordered' },
    ],
  })
  const refused = await run(breaking.deps, ctx.token)
  assert.equal(refused.httpStatus, 409)
  assert.ok(breaking.calls.includes(`compat:${first?.deckJsonSha256}`))
  assert.match(refused.body.errors[0]?.message ?? '', /new notetype/)
  assert.equal(refused.body.errors[0]?.where, 'notetypes: basic')
  const appended = await run(
    ctx.deps({
      deck: release('v3'),
      files: { 'deck.json': { sha256: sha('c'), size: 12 } },
      compat: [{ notetype: 'basic', kind: 'appended_fields', detail: 'fields added: Extra' }],
    }).deps,
    ctx.token,
  )
  assert.equal(appended.httpStatus, 200)
  assert.equal(appended.body.warnings.length, 1)
  assert.match(appended.body.warnings[0] ?? '', /basic.*Extra.*full sync/)
  assert.equal(ctx.publish.versions.length, 2)
  assert.equal(ctx.publish.editions[0]?.latest, ctx.publish.versions[1]?.id)
})

void test('a concurrent publish of the same version: same content is already published, else 409', async () => {
  const files = { 'deck.json': { sha256: sha('a'), size: 10 } }
  {
    const ctx = await setup()
    ctx.publish.race({ version: '2026-11-26-abc1234', deckJsonSha256: sha('a'), files })
    const result = await run(ctx.deps({ files }).deps, ctx.token)
    assert.equal(result.httpStatus, 200)
    assert.equal(result.body.status, 'already_published')
  }
  {
    const ctx = await setup()
    const other = { 'deck.json': { sha256: sha('z'), size: 10 } }
    ctx.publish.race({ version: '2026-11-26-abc1234', deckJsonSha256: sha('z'), files: other })
    const result = await run(ctx.deps({ files }).deps, ctx.token)
    assert.equal(result.httpStatus, 409)
  }
})

void test('the rate limiter allows a window of requests per key, then gives the delay', () => {
  let now = 0
  const limiter = windowRateLimiter({ limit: 3, windowMs: 10_000, clock: () => now })
  assert.equal(limiter(1), null)
  assert.equal(limiter(1), null)
  now = 4000
  assert.equal(limiter(1), null)
  assert.equal(limiter(1), 6) // the first request leaves the window at 10 s
  assert.equal(limiter(2), null) // another key has its own window
  now = 10_001
  assert.equal(limiter(1), null)
  // Keys whose window is over are forgotten.
  now = 100_000
  assert.equal(limiter(3), null)
  assert.equal(limiter.size(), 1)
})

void test('the token use is recorded only past the rate limit and the hidden check', async () => {
  const ctx = await setup()
  ctx.limit(5)
  await run(ctx.deps({}).deps, ctx.token)
  assert.equal(await ctx.lastUse(), null)
  ctx.limit(null)
  await ctx.setStatus('hidden')
  await run(ctx.deps({}).deps, ctx.token)
  assert.equal(await ctx.lastUse(), null)
  const other = await setup()
  await run(other.deps({ unpack: [{ where: 'archive', message: 'bad' }] }).deps, other.token)
  assert.ok(await other.lastUse())
})

void test('no free publish slot in time: 503 with Retry-After, nothing read', async () => {
  const ctx = await setup()
  ctx.busy()
  const { deps, calls } = ctx.deps({})
  const result = await run(deps, ctx.token)
  assert.equal(result.httpStatus, 503)
  assert.equal(result.retryAfter, 30)
  assert.equal(result.body.status, 'rejected')
  assert.deepEqual(calls, [])
})

void test('the publish slot is released after success, refusal and error', async () => {
  const ctx = await setup()
  await run(ctx.deps({}).deps, ctx.token)
  await run(ctx.deps({ check: [{ where: 'x', message: 'y' }] }).deps, ctx.token)
  const { deps } = ctx.deps({})
  await assert.rejects(
    run(
      {
        ...deps,
        workspace: () => ({
          ...deps.workspace('body'),
          receive: async () => {
            throw new Error('disk')
          },
        }),
      },
      ctx.token,
    ),
    /disk/,
  )
  // A workspace that cannot even be set up.
  await assert.rejects(
    run(
      {
        ...deps,
        workspace: () => {
          throw new Error('no workspace')
        },
      },
      ctx.token,
    ),
    /no workspace/,
  )
  assert.deepEqual(ctx.slots, { taken: 4, released: 4, weights: [1, 1, 1, 1] })
  // Refused before the slot: none taken.
  await run(ctx.deps({}).deps, ctx.token, '..')
  assert.equal(ctx.slots.taken, 4)
})

void test('a deck.json over 16 MiB takes both slots, after unpack and before check', async () => {
  assert.equal(EXCLUSIVE_DECK_JSON_BYTES, 16_777_216)
  const ctx = await setup()
  // At the limit: one slot only.
  await run(ctx.deps({ deckBytes: EXCLUSIVE_DECK_JSON_BYTES }).deps, ctx.token)
  assert.deepEqual(ctx.slots, { taken: 1, released: 1, weights: [1] })
  // Over it: the first slot is given back, then both are taken, then the checks run.
  const heavy = ctx.deps({ deckBytes: EXCLUSIVE_DECK_JSON_BYTES + 1 })
  const result = await run(heavy.deps, ctx.token)
  assert.equal(result.httpStatus, 200)
  assert.deepEqual(ctx.slots, { taken: 3, released: 3, weights: [1, 1, 2] })
  assert.deepEqual(heavy.calls.slice(0, 5), [
    'receive',
    'unpack:en',
    'materialize',
    'check',
    'deckJson',
  ])
})

void test('both slots not free for a large deck.json: 503, nothing checked, slot released', async () => {
  const ctx = await setup()
  ctx.busyForHeavy()
  const { deps, calls } = ctx.deps({ deckBytes: EXCLUSIVE_DECK_JSON_BYTES + 1 })
  const result = await run(deps, ctx.token)
  assert.equal(result.httpStatus, 503)
  assert.equal(result.retryAfter, 30)
  assert.deepEqual(calls, ['receive', 'unpack:en', 'materialize', 'dispose'])
  assert.deepEqual(ctx.slots, { taken: 1, released: 1, weights: [1] })
})

void test('another version recorded meanwhile: steps 8-9 run again against it, once', async () => {
  const files = (tag: string) => ({ 'deck.json': { sha256: sha(tag), size: 10 } })
  {
    // v1 published; then v3 commits between our step 9 and step 10.
    const ctx = await setup()
    await run(ctx.deps({ deck: release('v1'), files: files('1') }).deps, ctx.token)
    const v1 = ctx.publish.versions[0]
    ctx.publish.interleave({ version: 'v3', deckJsonSha256: sha('3'), files: files('3') })
    const { deps, calls } = ctx.deps({ deck: release('v2'), files: files('2') })
    const result = await run(deps, ctx.token)
    assert.equal(result.httpStatus, 200, JSON.stringify(result.body))
    assert.deepEqual(
      calls.filter((call) => call.startsWith('compat:')),
      [`compat:${v1?.deckJsonSha256}`, `compat:${sha('3')}`],
    )
    // Recorded against v3, and latest is the version received last: v2.
    const v3 = ctx.publish.versions.find((v) => v.version === 'v3')
    assert.equal(ctx.publish.records.at(-1), v3?.id)
    const v2 = ctx.publish.versions.find((v) => v.version === 'v2')
    assert.equal(ctx.publish.editions[0]?.latest, v2?.id)
  }
  {
    // The newer latest version is incompatible: 409 from the second compat.
    const ctx = await setup()
    await run(ctx.deps({ deck: release('v1'), files: files('1') }).deps, ctx.token)
    ctx.publish.interleave({ version: 'v3', deckJsonSha256: sha('3'), files: files('3') })
    const result = await run(
      ctx.deps({
        deck: release('v2'),
        files: files('2'),
        compat: [{ notetype: 'basic', kind: 'breaking', detail: 'changed' }],
      }).deps,
      ctx.token,
    )
    assert.equal(result.httpStatus, 409)
  }
  {
    // It changes again: 409, retry.
    const ctx = await setup()
    await run(ctx.deps({ deck: release('v1'), files: files('1') }).deps, ctx.token)
    ctx.publish.interleave(
      { version: 'v3', deckJsonSha256: sha('3'), files: files('3') },
      { version: 'v4', deckJsonSha256: sha('4'), files: files('4') },
    )
    const result = await run(ctx.deps({ deck: release('v2'), files: files('2') }).deps, ctx.token)
    assert.equal(result.httpStatus, 409)
    assert.match(result.body.errors[0]?.message ?? '', /at the same time/)
    assert.equal(ctx.publish.versions.filter((v) => v.version === 'v2').length, 0)
  }
})

void test('the publish semaphore: holders, waiting in order, timeout, release once', async () => {
  const slots = semaphore({ max: 2, waitMs: 50 })
  const a = present(await slots.acquire())
  const b = present(await slots.acquire())
  assert.deepEqual(slots.state(), { active: 2, waiting: 0 })
  // A third waits, then gives up.
  assert.equal(await slots.acquire(), null)
  assert.deepEqual(slots.state(), { active: 2, waiting: 0 })
  // A waiter gets the slot of a holder that releases, in order.
  const order: string[] = []
  const c = slots.acquire().then((release) => {
    order.push('c')
    return release
  })
  const d = slots.acquire().then((release) => {
    order.push('d')
    return release
  })
  a()
  a() // released twice: counted once
  const cRelease = present(await c)
  assert.deepEqual(order, ['c'])
  assert.deepEqual(slots.state(), { active: 2, waiting: 1 })
  b()
  const dRelease = present(await d)
  assert.deepEqual(order, ['c', 'd'])
  // Released on error by the caller's finally.
  await assert.rejects(
    (async () => {
      try {
        throw new Error('boom')
      } finally {
        cRelease()
      }
    })(),
    /boom/,
  )
  dRelease()
  assert.deepEqual(slots.state(), { active: 0, waiting: 0 })
})

void test('the publish semaphore: weights, heavy waiter served in order, none starves', async () => {
  const slots = semaphore({ max: 2, waitMs: 50 })
  assert.throws(() => slots.acquire(3), RangeError)
  assert.throws(() => slots.acquire(0), RangeError)
  const a = present(await slots.acquire())
  // A weight of 2 waits for the other permit, and nothing overtakes it.
  const order: string[] = []
  const heavy = slots.acquire(2).then((release) => {
    order.push('heavy')
    return release
  })
  const light = slots.acquire().then((release) => {
    order.push('light')
    return release
  })
  assert.deepEqual(slots.state(), { active: 1, waiting: 2 })
  a()
  const heavyRelease = present(await heavy)
  assert.deepEqual(order, ['heavy'])
  assert.deepEqual(slots.state(), { active: 2, waiting: 1 })
  heavyRelease()
  heavyRelease() // released twice: counted once
  const lightRelease = present(await light)
  assert.deepEqual(order, ['heavy', 'light'])
  assert.deepEqual(slots.state(), { active: 1, waiting: 0 })
  lightRelease()
  assert.deepEqual(slots.state(), { active: 0, waiting: 0 })
  // A heavy waiter that gives up lets the light ones behind it through.
  const held = present(await slots.acquire())
  const giveUp = slots.acquire(2)
  const behind = slots.acquire()
  assert.equal(await giveUp, null)
  const behindRelease = present(await behind)
  assert.deepEqual(slots.state(), { active: 2, waiting: 0 })
  held()
  behindRelease()
  assert.deepEqual(slots.state(), { active: 0, waiting: 0 })
})

void test('a pending deck receives at most 3 versions until it is approved', async () => {
  assert.equal(MAX_PENDING_DECK_VERSIONS, 3)
  const ctx = await setup()
  for (const n of [1, 2, 3]) {
    const { deps } = ctx.deps({
      deck: release(`v${n}`),
      files: { 'deck.json': { sha256: sha(`v${n}`), size: 10 } },
    })
    assert.equal((await run(deps, ctx.token)).body.status, 'pending_review')
  }
  // Another edition counts too: 3 versions in total.
  const fourth = ctx.deps({
    deck: deckJson({ version: 'v4', edition: 'fr' }),
    files: { 'deck.json': { sha256: sha('v4'), size: 10 } },
  })
  const refused = await run(fourth.deps, ctx.token, 'fr')
  assert.equal(refused.httpStatus, 403)
  assert.equal(refused.body.status, 'rejected')
  assert.equal(present(refused.body.errors[0]).where, 'quota')
  assert.match(present(refused.body.errors[0]).message, /awaits approval.*3 versions/)
  assert.ok(!fourth.calls.includes('keep'), 'nothing stored')
  assert.equal(ctx.publish.versions.length, 3)
  // A re-run of a received version is still recognised.
  const rerun = ctx.deps({
    deck: release('v2'),
    files: { 'deck.json': { sha256: sha('v2'), size: 10 } },
  })
  assert.equal((await run(rerun.deps, ctx.token)).body.status, 'already_published')
  // Once approved, the deck publishes again.
  await ctx.setStatus('approved')
  assert.equal((await run(fourth.deps, ctx.token, 'fr')).body.status, 'published')
})

void test('an author stores at most 2 GiB, each distinct file they hold counted once', async () => {
  assert.equal(MAX_AUTHOR_STORED_BYTES, 2 * 1024 ** 3)
  const ctx = await setup()
  await ctx.setStatus('approved')
  ctx.publish.useBytes(MAX_AUTHOR_STORED_BYTES - 100)
  const fits = ctx.deps({
    deck: release('v1'),
    files: {
      'deck.json': { sha256: sha('v1'), size: 60 },
      'media/a.png': { sha256: sha('a'), size: 40 },
    },
  })
  assert.equal((await run(fits.deps, ctx.token)).body.status, 'published')
  // The same media again in a new version counts no more; one new byte is over the limit.
  const over = ctx.deps({
    deck: release('v2'),
    files: {
      'deck.json': { sha256: sha('v2'), size: 1 },
      'media/a.png': { sha256: sha('a'), size: 40 },
    },
  })
  const refused = await run(over.deps, ctx.token)
  assert.equal(refused.httpStatus, 403)
  assert.equal(present(refused.body.errors[0]).where, 'quota')
  assert.match(present(refused.body.errors[0]).message, /2\.00 GiB the hub stores per author/)
  assert.match(present(refused.body.errors[0]).message, /This version \(0\.00 GiB\)/)
  assert.ok(!over.calls.includes('keep'), 'checked before storing')
})

void test('an upload not received in time is refused with 408', async () => {
  const ctx = await setup()
  const { deps, calls } = ctx.deps({ receive: 'too_slow' })
  const result = await run(deps, ctx.token)
  assert.equal(result.httpStatus, 408)
  assert.equal(present(result.body.errors[0]).where, 'archive')
  assert.match(present(result.body.errors[0]).message, /took too long/)
  assert.deepEqual(calls, ['receive', 'dispose'])
  assert.equal(ctx.slots.released, ctx.slots.taken)
})

void test('the summary keeps the deck icon when deck.json has one, and none otherwise', async () => {
  const ctx = await setup()
  const { deps } = ctx.deps({ deck: deckJson({ icon: '📘' }) })
  assert.equal((await run(deps, ctx.token)).httpStatus, 200)
  assert.equal(Reflect.get(Object(present(ctx.publish.versions[0]).summary), 'icon'), '📘')
  const plain = await setup()
  assert.equal((await run(plain.deps({}).deps, plain.token)).httpStatus, 200)
  assert.equal('icon' in Object(present(plain.publish.versions[0]).summary), false)
})

void test('a stored version rewrites the deck row once, a refused one does not', async () => {
  const ctx = await setup()
  ctx.upserts.length = 0 // the deck's creation wrote its tags
  assert.equal((await run(ctx.deps({}).deps, ctx.token)).httpStatus, 200)
  assert.deepEqual(ctx.upserts, [ctx.deck.id])
  const before = ctx.upserts.length
  await run(ctx.deps({}).deps, 'wrong-token')
  assert.equal(ctx.upserts.length, before)
})

const GIB = 1024 ** 3
const MIB = 1024 ** 2

void test('a light edition: held media are linked, only the archive is kept, the version is whole', async () => {
  const ctx = await setup()
  const held = { sha256: sha('held'), size: 40 }
  ctx.publish.hold(held)
  const files = {
    'deck.json': { sha256: sha('a'), size: 10 },
    'media/a.png': held,
    'media/copy.png': held,
  }
  const { deps, calls, kept } = ctx.deps({ files, absent: ['media/a.png', 'media/copy.png'] })
  const result = await run(deps, ctx.token)
  assert.equal(result.httpStatus, 200, JSON.stringify(result.body))
  assert.equal(result.body.status, 'pending_review')
  // Materialized after unpacking, before the checker; kept and recorded in the blob window.
  assert.deepEqual(calls, [
    'receive',
    'unpack:en',
    'materialize',
    'check',
    'deckJson',
    'files',
    'received',
    'window(',
    'keep',
    'record',
    ')window',
    'dispose',
  ])
  assert.deepEqual(ctx.publish.heldQueries, [[sha('held')]])
  assert.deepEqual(kept, [['deck.json']])
  const input = present(ctx.publish.recordInputs[0])
  assert.deepEqual(input.files, files)
  assert.deepEqual(input.received, [{ sha256: sha('a'), size: 10 }])
  assert.deepEqual(input.linked, [sha('held')])
  // The stored version is the complete edition.
  const version = present(ctx.publish.versions[0])
  assert.deepEqual(version.files, files)
  assert.equal(Reflect.get(Object(version.summary), 'size'), 90)
})

void test('a light edition omitting a file the author does not hold is 422, never checked', async () => {
  const ctx = await setup()
  ctx.publish.hold({ sha256: sha('held'), size: 40 })
  const { deps, calls } = ctx.deps({
    files: {
      'deck.json': { sha256: sha('a'), size: 10 },
      'media/a.png': { sha256: sha('held'), size: 40 },
      'media/b.png': { sha256: sha('not held'), size: 40 },
    },
    absent: ['media/a.png', 'media/b.png'],
  })
  const result = await run(deps, ctx.token)
  assert.equal(result.httpStatus, 422)
  assert.equal(result.body.status, 'rejected')
  assert.deepEqual(
    result.body.errors.map((issue) => issue.where),
    ['media/b.png'],
  )
  assert.ok(!calls.includes('check'), JSON.stringify(calls))
  assert.ok(!calls.includes('keep'))
  assert.equal(calls.at(-1), 'dispose')
  assert.equal(ctx.publish.versions.length, 0)
  assert.equal(ctx.slots.released, ctx.slots.taken)
})

void test('the quota counts what the author holds plus only the new bytes of the edition', async () => {
  const ctx = await setup()
  await ctx.setStatus('approved')
  const old = { sha256: sha('old'), size: Math.round(1.9 * GIB) }
  ctx.publish.hold(old)
  const edition = (version: string, fresh: number) =>
    ctx.deps({
      deck: deckJson({ version }),
      files: {
        'deck.json': { sha256: sha(version), size: 10 },
        'media/old.bin': old,
        'media/new.bin': { sha256: sha(`new ${version}`), size: fresh },
      },
      absent: ['media/old.bin'],
    })
  // 1.90 GiB held and 200 MiB new: over 2 GiB, and the message shows only the new bytes.
  const over = edition('v1', 200 * MIB)
  const refused = await run(over.deps, ctx.token)
  assert.equal(refused.httpStatus, 403)
  assert.equal(present(refused.body.errors[0]).where, 'quota')
  assert.match(
    present(refused.body.errors[0]).message,
    /^This version \(0\.20 GiB\) would take your decks past the 2\.00 GiB the hub stores per author \(1\.90 GiB used\)/,
  )
  assert.ok(!over.calls.includes('keep'))
  // 50 MiB new: the re-used 1.90 GiB is not counted again.
  const fits = await run(edition('v2', 50 * MIB).deps, ctx.token)
  assert.equal(fits.httpStatus, 200, JSON.stringify(fits.body))
  assert.equal(fits.body.status, 'published')
})

void test('a light re-run of a version first sent whole is already published', async () => {
  const ctx = await setup()
  const media = { sha256: sha('m'), size: 40 }
  const files = { 'deck.json': { sha256: sha('a'), size: 10 }, 'media/a.png': media }
  assert.equal((await run(ctx.deps({ files }).deps, ctx.token)).httpStatus, 200)
  // The first publish made the media a holding: the re-run omits it, and is the same version.
  const light = ctx.deps({ files, absent: ['media/a.png'] })
  const again = await run(light.deps, ctx.token)
  assert.equal(again.httpStatus, 200, JSON.stringify(again.body))
  assert.equal(again.body.status, 'already_published')
  assert.ok(!light.calls.includes('keep'))
  assert.equal(ctx.publish.versions.length, 1)
})

void test('a held file whose blob is gone: 422 on it, and the holding is forgotten', async () => {
  const ctx = await setup()
  ctx.publish.hold({ sha256: sha('held'), size: 40 })
  ctx.publish.hold({ sha256: sha('lost'), size: 50 })
  const files = {
    'deck.json': { sha256: sha('a'), size: 10 },
    'media/a.png': { sha256: sha('held'), size: 40 },
    'media/b.png': { sha256: sha('lost'), size: 50 },
  }
  const { deps, calls } = ctx.deps({
    files,
    absent: ['media/a.png', 'media/b.png'],
    goneBlobs: ['media/b.png'],
  })
  const result = await run(deps, ctx.token)
  assert.equal(result.httpStatus, 422)
  assert.deepEqual(
    result.body.errors.map((issue) => issue.where),
    ['media/b.png'],
  )
  // The author's holding of the lost file is dropped: a "missing" query now asks for it.
  assert.deepEqual(ctx.publish.forgotten, [{ author: ctx.deck.authorId, sha256s: [sha('lost')] }])
  assert.deepEqual(
    [...(await ctx.publish.holdings.held(ctx.deck.authorId, [sha('held'), sha('lost')]))],
    [sha('held')],
  )
  assert.ok(!calls.includes('check'))
  assert.equal(ctx.publish.versions.length, 0)
})

void test('a linked holding gone before the record is 409 on media, nothing published', async () => {
  const ctx = await setup()
  ctx.publish.hold({ sha256: sha('held'), size: 40 })
  ctx.publish.loseHoldingOnNextRecord()
  const { deps, calls } = ctx.deps({
    files: {
      'deck.json': { sha256: sha('a'), size: 10 },
      'media/a.png': { sha256: sha('held'), size: 40 },
    },
    absent: ['media/a.png'],
  })
  ctx.upserts.length = 0
  const result = await run(deps, ctx.token)
  assert.equal(result.httpStatus, 409)
  assert.equal(result.body.status, 'rejected')
  assert.deepEqual(result.body.errors, [
    { where: 'media', message: 'Some media expired while publishing. Re-run the workflow.' },
  ])
  assert.equal(result.body.version, '2026-11-26-abc1234')
  assert.equal(ctx.publish.versions.length, 0)
  assert.deepEqual(ctx.upserts, [])
  assert.equal(calls.at(-1), 'dispose')
})

void test('the same content under another version is unchanged: no version, nothing stored', async () => {
  const ctx = await setup()
  await ctx.setStatus('approved')
  const media = { sha256: sha('m'), size: 40 }
  const files = (tag: string) => ({
    'deck.json': { sha256: sha(tag), size: 10 },
    'media/a.png': media,
  })
  const first = await run(
    ctx.deps({ deck: deckJson({ version: 'v1' }), files: files('v1') }).deps,
    ctx.token,
  )
  assert.equal(first.body.status, 'published')
  const upserts = ctx.upserts.length
  // A README-only commit: a new version stamp (so a new deck.json hash), the same notes and media.
  const again = ctx.deps({
    deck: deckJson({ version: 'v2', generator: 'engrami 0.7.0' }),
    files: files('v2'),
  })
  const result = await run(again.deps, ctx.token)
  assert.equal(result.httpStatus, 200)
  assert.deepEqual(result.body, {
    status: 'unchanged',
    version: 'v1',
    notes: 3,
    warnings: [],
    errors: [],
  })
  assert.equal(ctx.publish.versions.length, 1)
  assert.ok(!again.calls.includes('keep'), 'nothing stored')
  assert.ok(!again.calls.some((call) => call.startsWith('compat:')), 'nothing compared')
  assert.equal(ctx.upserts.length, upserts, 'the catalogue is not touched')
  assert.ok(again.calls.includes('dispose'))
  // The key order of deck.json changes nothing either.
  const reordered = ctx.deps({
    deck: {
      media: [],
      notes: [{}, {}, {}],
      notetypes: [],
      deck: { ...deckJson({ version: 'v3' }).deck },
      format: 'engrami/1',
    },
    files: files('v3'),
  })
  assert.equal((await run(reordered.deps, ctx.token)).body.status, 'unchanged')
  assert.equal(ctx.publish.versions.length, 1)
})

void test('a change of a note, a media file or a visible deck key is a new version', async () => {
  const base = { 'deck.json': { sha256: sha('v1'), size: 10 } }
  const changes: [string, Script][] = [
    ['a note', { deck: { ...deckJson({ version: 'v2' }), notes: [{}, {}, { guid: 'x' }] } }],
    ['a notetype', { deck: { ...deckJson({ version: 'v2' }), notetypes: [{ id: 'basic' }] } }],
    [
      'a media file',
      {
        deck: deckJson({ version: 'v2' }),
        files: { ...base, 'media/a.png': { sha256: sha('new'), size: 1 } },
      },
    ],
    ['the description', { deck: deckJson({ version: 'v2', description: 'Verbes irréguliers' }) }],
    ['the name', { deck: deckJson({ version: 'v2', name: 'Verbs!' }) }],
    ['the icon', { deck: deckJson({ version: 'v2', icon: '📘' }) }],
    ['the study options', { deck: deckJson({ version: 'v2', options: { new_per_day: 5 } }) }],
  ]
  for (const [what, script] of changes) {
    const ctx = await setup()
    await ctx.setStatus('approved')
    await run(ctx.deps({ deck: deckJson({ version: 'v1' }), files: base }).deps, ctx.token)
    const result = await run(
      ctx.deps({ files: { 'deck.json': { sha256: sha('v2'), size: 10 } }, ...script }).deps,
      ctx.token,
    )
    assert.equal(result.body.status, 'published', what)
    assert.equal(result.body.version, 'v2', what)
    assert.equal(ctx.publish.versions.length, 2, what)
  }
  // The same media file under another sha256 (its bytes changed) is a change too.
  const ctx = await setup()
  await ctx.setStatus('approved')
  const withMedia = (version: string, media: string) =>
    ctx.deps({
      deck: deckJson({ version }),
      files: {
        'deck.json': { sha256: sha(version), size: 10 },
        'media/a.png': { sha256: sha(media), size: 1 },
      },
    }).deps
  await run(withMedia('v1', 'old bytes'), ctx.token)
  assert.equal((await run(withMedia('v2', 'new bytes'), ctx.token)).body.status, 'published')
  // And going back to the first content is a change from the latest.
  assert.equal((await run(withMedia('v3', 'old bytes'), ctx.token)).body.status, 'published')
  assert.equal(ctx.publish.versions.length, 3)
})

void test('unchanged is judged per edition, against its latest version', async () => {
  const ctx = await setup()
  await ctx.setStatus('approved')
  const edition = (code: string, version: string, over: Record<string, unknown> = {}) =>
    ctx.deps({
      deck: deckJson({ version, edition: code, ...over }),
      files: { 'deck.json': { sha256: sha(`${code} ${version}`), size: 10 } },
    }).deps
  // The two editions of one build: the second's content equals the first's, in another edition.
  assert.equal((await run(edition('en', 'v1'), ctx.token, 'en')).body.status, 'published')
  assert.equal((await run(edition('fr', 'v1'), ctx.token, 'fr')).body.status, 'published')
  // The next build changes only the French edition.
  const en = await run(edition('en', 'v2'), ctx.token, 'en')
  assert.equal(en.body.status, 'unchanged')
  assert.equal(en.body.version, 'v1')
  const fr = await run(edition('fr', 'v2', { name: 'Verbes' }), ctx.token, 'fr')
  assert.equal(fr.body.status, 'published')
  assert.equal(fr.body.version, 'v2')
  assert.equal(ctx.publish.versions.length, 3)
  // Unchanged against the latest version, not an older one: v3 of fr equals v1 of fr.
  assert.equal((await run(edition('fr', 'v3'), ctx.token, 'fr')).body.status, 'published')
})

void test('a pending deck gets unchanged too, and it counts no version against its quota', async () => {
  const ctx = await setup()
  for (const n of [1, 2, 3, 4]) {
    const result = await run(
      ctx.deps({
        deck: deckJson({ version: `v${n}` }),
        files: { 'deck.json': { sha256: sha(`v${n}`), size: 10 } },
      }).deps,
      ctx.token,
    )
    assert.equal(result.body.status, n === 1 ? 'pending_review' : 'unchanged')
  }
  assert.equal(ctx.publish.versions.length, 1)
})

void test('a latest version recorded before fingerprints is not unchanged', async () => {
  const ctx = await setup()
  await ctx.setStatus('approved')
  await run(ctx.deps({ deck: deckJson({ version: 'v1' }) }).deps, ctx.token)
  // As a version received before this change: no fingerprint.
  present(ctx.publish.versions[0]).contentSha256 = null
  const result = await run(
    ctx.deps({
      deck: deckJson({ version: 'v2' }),
      files: { 'deck.json': { sha256: sha('v2'), size: 10 } },
    }).deps,
    ctx.token,
  )
  assert.equal(result.body.status, 'published')
  assert.equal(ctx.publish.versions.length, 2)
})

void test('a concurrent publish of the same content wins: the other one is unchanged', async () => {
  const ctx = await setup()
  await ctx.setStatus('approved')
  await run(
    ctx.deps({ deck: deckJson({ version: 'v1', name: 'Old' }), files: DECK_ONLY }).deps,
    ctx.token,
  )
  const files = { 'deck.json': { sha256: sha('v3'), size: 10 } }
  // v2, with the content v3 brings, commits between our step 9 and step 10.
  ctx.publish.interleave({
    version: 'v2',
    deckJsonSha256: sha('v2'),
    files,
    contentSha256: hash(contentText(deckJson({ version: 'v2' }), files)),
  })
  const result = await run(ctx.deps({ deck: deckJson({ version: 'v3' }), files }).deps, ctx.token)
  assert.equal(result.body.status, 'unchanged')
  assert.equal(result.body.version, 'v2')
  assert.equal(ctx.publish.versions.length, 2)
})

// Verified publishing: an `ens_` token, opened by the exchange of a GitHub OIDC token, publishes
// like the deck's token and records where the version was built (its `source`).

/** The answer to an unknown or revoked token, whatever check refused it. */
const INVALID_TOKEN = {
  httpStatus: 401,
  body: {
    status: 'rejected',
    version: '',
    notes: 0,
    warnings: [],
    errors: [{ where: 'token', message: 'Invalid or revoked publish token.' }],
  },
}

void test('an ens_ token publishes and the version carries its source', async () => {
  const ctx = await setup()
  const token = await ctx.session()
  assert.match(token, /^ens_[A-Za-z0-9_-]{43}$/)
  const { deps, calls } = ctx.deps({})
  const result = await run(deps, token)
  assert.equal(result.httpStatus, 200)
  assert.equal(result.body.status, 'pending_review')
  assert.deepEqual(present(ctx.publish.recordInputs[0]).source, SOURCE)
  assert.deepEqual(present(ctx.publish.versions[0]).source, SOURCE)
  // A new version takes its source in the record, not by a later write.
  assert.deepEqual(ctx.publish.attachCalls, [])
  assert.ok(calls.includes('record'))
})

void test('an enk_ publish records no source', async () => {
  const ctx = await setup()
  const first = await run(ctx.deps({}).deps, ctx.token)
  assert.equal(first.body.status, 'pending_review')
  assert.ok(!('source' in present(ctx.publish.recordInputs[0])))
  assert.equal(present(ctx.publish.versions[0]).source, undefined)
  // Its re-run and an unchanged publish touch no source either.
  assert.equal((await run(ctx.deps({}).deps, ctx.token)).body.status, 'already_published')
  const unchanged = await run(ctx.deps({ deck: deckJson({ version: 'v2' }) }).deps, ctx.token)
  assert.equal(unchanged.body.status, 'unchanged')
  assert.deepEqual(ctx.publish.attachCalls, [])
  assert.equal(present(ctx.publish.versions[0]).source, undefined)
})

void test('an unchanged verified publish adds the source to a latest version that has none', async () => {
  const ctx = await setup()
  await ctx.setStatus('approved')
  const v1 = { 'deck.json': { sha256: sha('v1'), size: 10 } }
  const first = await run(
    ctx.deps({ deck: deckJson({ version: 'v1' }), files: v1 }).deps,
    ctx.token,
  )
  assert.equal(first.body.status, 'published')
  const token = await ctx.session()
  const v2 = { 'deck.json': { sha256: sha('v2'), size: 10 } }
  const result = await run(ctx.deps({ deck: deckJson({ version: 'v2' }), files: v2 }).deps, token)
  assert.equal(result.httpStatus, 200)
  assert.deepEqual(result.body, {
    status: 'unchanged',
    version: 'v1',
    notes: 3,
    warnings: [],
    errors: [],
  })
  assert.equal(ctx.publish.versions.length, 1)
  assert.deepEqual(present(ctx.publish.versions[0]).source, SOURCE)
  assert.deepEqual(ctx.publish.attachCalls, [present(ctx.publish.versions[0]).id])
})

void test('an already_published verified re-run adds the source to that version when it has none', async () => {
  const ctx = await setup()
  assert.equal((await run(ctx.deps({}).deps, ctx.token)).body.status, 'pending_review')
  const token = await ctx.session()
  const rerun = await run(ctx.deps({}).deps, token)
  assert.equal(rerun.httpStatus, 200)
  assert.equal(rerun.body.status, 'already_published')
  assert.deepEqual(present(ctx.publish.versions[0]).source, SOURCE)
  // A concurrent publish of the same version wins the unique index: judged as a re-run, and the
  // version it recorded gets the source too.
  await ctx.setStatus('approved')
  const files = { 'deck.json': { sha256: sha('v9'), size: 10 } }
  ctx.publish.race({ version: 'v9', deckJsonSha256: sha('v9'), files })
  const raced = await run(ctx.deps({ deck: release('v9'), files }).deps, token)
  assert.equal(raced.body.status, 'already_published')
  const winner = present(ctx.publish.versions.find((v) => v.version === 'v9'))
  assert.deepEqual(winner.source, SOURCE)
  assert.equal(ctx.publish.versions.length, 2)
})

void test('a verified publish never replaces an existing source', async () => {
  const ctx = await setup()
  await ctx.setStatus('approved')
  const v1 = { 'deck.json': { sha256: sha('v1'), size: 10 } }
  const first = await run(
    ctx.deps({ deck: deckJson({ version: 'v1' }), files: v1 }).deps,
    await ctx.session(),
  )
  assert.equal(first.body.status, 'published')
  // A later commit with the same content: a re-run of v1, then a new stamp (unchanged).
  const later = await ctx.session(provenance('b'))
  const rerun = await run(ctx.deps({ deck: deckJson({ version: 'v1' }), files: v1 }).deps, later)
  assert.equal(rerun.body.status, 'already_published')
  const v2 = { 'deck.json': { sha256: sha('v2'), size: 10 } }
  const same = await run(ctx.deps({ deck: deckJson({ version: 'v2' }), files: v2 }).deps, later)
  assert.equal(same.body.status, 'unchanged')
  assert.deepEqual(present(ctx.publish.versions[0]).source, SOURCE, 'the first proof stands')
  assert.deepEqual(ctx.publish.attachCalls, [], 'a version with a source is not written to')
  // The deck's token changes nothing either.
  assert.equal(
    (await run(ctx.deps({ deck: deckJson({ version: 'v1' }), files: v1 }).deps, ctx.token)).body
      .status,
    'already_published',
  )
  assert.deepEqual(present(ctx.publish.versions[0]).source, SOURCE)
})

void test('an ens_ token stops working once its deck is unlinked or publishing is turned off', async () => {
  // Unlinked while the session is still valid (a large publish mid-run).
  const unlinked = await setup()
  const token = await unlinked.session()
  assert.equal((await run(unlinked.deps({}).deps, token)).httpStatus, 200)
  await unlinked.links.remove(unlinked.deck.id)
  const afterUnlink = unlinked.deps({})
  assert.deepEqual(await run(afterUnlink.deps, token), INVALID_TOKEN)
  assert.ok(!afterUnlink.calls.includes('receive'), 'nothing is received')
  // Publishing turned off.
  const off = await setup()
  const offToken = await off.session()
  await off.links.updateSettings(off.deck.id, { publishing: false })
  assert.deepEqual(await run(off.deps({}).deps, offToken), INVALID_TOKEN)
  // Linked to another repository since (a session the relink did not revoke).
  const moved = await setup()
  const movedToken = await moved.session()
  await moved.links.remove(moved.deck.id)
  await moved.linkRepository(REPO_ID + 1)
  assert.deepEqual(await run(moved.deps({}).deps, movedToken), INVALID_TOKEN)
  // The deck's token still works in every case.
  assert.equal((await run(moved.deps({}).deps, moved.token)).httpStatus, 200)
})

void test('an expired ens_ token is 401 Invalid or revoked publish token.', async () => {
  const ctx = await setup()
  const token = await ctx.session()
  ctx.later(SESSION_MS - 1000)
  assert.equal((await run(ctx.deps({}).deps, token)).httpStatus, 200)
  ctx.later(1000)
  const expired = ctx.deps({})
  assert.deepEqual(await run(expired.deps, token), INVALID_TOKEN)
  assert.ok(!expired.calls.includes('receive'))
  // A well-formed token no session holds, and a malformed one, get the same answer.
  const unknown = newPublishToken(random, hash, SESSION_TOKEN_PREFIX).token
  assert.deepEqual(await run(ctx.deps({}).deps, unknown), INVALID_TOKEN)
  assert.deepEqual(await run(ctx.deps({}).deps, 'ens_short'), INVALID_TOKEN)
})

void test('a hidden deck refuses an ens_ token as it refuses the deck token', async () => {
  const ctx = await setup()
  const token = await ctx.session()
  await ctx.setStatus('hidden')
  const viaSession = await run(ctx.deps({}).deps, token)
  const viaToken = await run(ctx.deps({}).deps, ctx.token)
  assert.equal(viaSession.httpStatus, 410)
  assert.deepEqual(viaSession, viaToken)
})

void test("an ens_ token does not change the deck token's last use", async () => {
  const ctx = await setup()
  const token = await ctx.session()
  assert.equal((await run(ctx.deps({}).deps, token)).httpStatus, 200)
  assert.equal(await ctx.lastUse(), null)
  await run(ctx.deps({}).deps, ctx.token)
  assert.ok(await ctx.lastUse(), 'the deck token records its own use')
})
