import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { test } from 'node:test'
import {
  chooseHandle,
  createDeck,
  regenerateToken,
  type PublisherDeps,
} from '../src/modules/decks/application/decks'
import {
  missingMedia,
  uploadMedia,
  type MediaChunkWorkspace,
  type MediaDeps,
} from '../src/modules/decks/application/media'
import type { HoldingsStore } from '../src/modules/decks/application/ports'
import type { PublishIssue } from '../src/modules/decks/application/publish'
import type { MediaRef } from '../src/modules/decks/domain/media'
import { MAX_AUTHOR_STORED_BYTES } from '../src/modules/decks/domain/quotas'
import { windowRateLimiter } from '../src/modules/decks/adapters/http/rate-limit'
import { missingQueryBody } from '../src/modules/decks/adapters/http/missing-body'
import { RequestError } from '../src/core/http/request-guards'
import { MEDIA_UPLOAD_RATE, MISSING_RATE } from '../src/modules/decks/composition'
import { MEDIA_GC_TASK } from '../src/modules/decks/composition'
import {
  collectMedia,
  type BlobFiles,
  type GcStore,
} from '../src/modules/decks/application/media-gc'
import { blobFiles, blobPath } from '../src/modules/decks/adapters/files/blob-store'
import {
  EXCLUSIVE_LOCK_TIMEOUT,
  MEDIA_BLOB_LOCK_KEY,
  withBlobLock,
} from '../src/modules/decks/adapters/payload/blob-lock'
import { decksModule } from '../src/modules/decks/module'
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Payload } from 'payload'
import { inMemoryDecksStore } from './support/in-memory-decks'
import { inMemoryGithubLinks } from './support/in-memory-github-links'
import { inMemoryPublishSessions } from './support/in-memory-publish-sessions'
import { newPublishToken, SESSION_TOKEN_PREFIX } from '../src/modules/decks/domain/token'
import { present } from './support/present'
import { TEST_TAGS, taggingDeps } from './support/in-memory-tags'
import {
  HOLDING_TTL_MS,
  isMediaFilename,
  isSha256,
  MAX_MEDIA_FILE_BYTES,
  MAX_MISSING_QUERY,
  parseMissingQuery,
} from '../src/modules/decks/domain/media'

const H = 'a'.repeat(64)
const G = 'b'.repeat(64)

void test('constants', () => {
  assert.equal(MAX_MEDIA_FILE_BYTES, 10_485_760)
  assert.equal(MAX_MISSING_QUERY, 50_000)
  assert.equal(HOLDING_TTL_MS, 7 * 86_400_000)
})

void test('isSha256 accepts 64 lowercase hex only', () => {
  assert.equal(isSha256(H), true)
  assert.equal(isSha256('0123456789abcdef'.repeat(4)), true)
  assert.equal(isSha256(H.toUpperCase()), false)
  assert.equal(isSha256('a'.repeat(63)), false)
  assert.equal(isSha256('a'.repeat(65)), false)
  assert.equal(isSha256(`${'a'.repeat(63)}g`), false)
})

void test('isMediaFilename', () => {
  for (const bad of ['', '.', '..', 'a/b', 'a\\b', 'a\u0000b', 'a'.repeat(256)]) {
    assert.equal(isMediaFilename(bad), false, JSON.stringify(bad))
  }
  assert.equal(isMediaFilename('a b.mp3'), true)
  assert.equal(isMediaFilename('日本.mp3'), true)
  assert.equal(isMediaFilename('a'.repeat(255)), true)
  // 86 three-byte characters are 258 bytes, though only 86 characters.
  assert.equal(isMediaFilename('日'.repeat(86)), false)
})

void test('parseMissingQuery deduplicates by sha256', () => {
  const result = parseMissingQuery({
    media: [
      { sha256: H, size: 3 },
      { sha256: H, size: 3 },
      { sha256: G, size: 0 },
    ],
  })
  assert.deepEqual(result, {
    ok: true,
    value: [
      { sha256: H, size: 3 },
      { sha256: G, size: 0 },
    ],
  })
})

void test('parseMissingQuery refuses too many entries', () => {
  const media = Array.from({ length: MAX_MISSING_QUERY + 1 }, () => ({ sha256: H, size: 1 }))
  const result = parseMissingQuery({ media })
  assert.equal(result.ok, false)
  assert.equal(result.error[0]?.where, 'media')
  assert.equal(parseMissingQuery({ media: media.slice(1) }).ok, true)
})

void test('parseMissingQuery refuses bad sizes, hashes and bodies', () => {
  for (const size of [-1, MAX_MEDIA_FILE_BYTES + 1, 1.5, '3']) {
    assert.equal(parseMissingQuery({ media: [{ sha256: H, size }] }).ok, false, String(size))
  }
  assert.equal(parseMissingQuery({ media: [{ sha256: H, size: MAX_MEDIA_FILE_BYTES }] }).ok, true)
  const badHash = parseMissingQuery({ media: [{ sha256: 'xyz', size: 1 }] })
  assert.equal(badHash.ok, false)
  assert.equal(badHash.error[0]?.where, 'media[0]')
  for (const body of [null, 3, 'x', [], {}, { media: 'x' }, { media: [null] }]) {
    assert.equal(parseMissingQuery(body).ok, false, JSON.stringify(body))
  }
})

// The use cases of the two media endpoints (application/media.ts), with fakes.

const sha = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')

/** Holdings by author: author → sha256 → size. */
function fakeHoldings() {
  const rows = new Map<number, Map<string, number>>()
  const of = (author: number) => {
    let mine = rows.get(author)
    if (!mine) rows.set(author, (mine = new Map<string, number>()))
    return mine
  }
  const heldQueries: { author: number; sha256s: string[] }[] = []
  const added: MediaRef[][] = []
  const store: HoldingsStore = {
    held: async (author, sha256s) => {
      heldQueries.push({ author, sha256s: [...sha256s] })
      return new Set(sha256s.filter((sha256) => of(author).has(sha256)))
    },
    heldBytes: async (author) => [...of(author).values()].reduce((sum, size) => sum + size, 0),
    addUnreferenced: async (author, files) => {
      added.push([...files])
      let count = 0
      for (const file of files)
        if (!of(author).has(file.sha256)) {
          of(author).set(file.sha256, file.size)
          count++
        }
      return count
    },
    forget: async (author, sha256s) => {
      for (const sha256 of sha256s) of(author).delete(sha256)
    },
  }
  return {
    store,
    heldQueries,
    added,
    hold: (author: number, file: MediaRef) => of(author).set(file.sha256, file.size),
  }
}

interface ChunkScript {
  receive?: 'ok' | 'too_large' | 'too_slow'
  unpack?: PublishIssue[]
  verify?: PublishIssue[]
  files?: MediaRef[]
}

function fakeChunk(script: ChunkScript, calls: string[]): MediaChunkWorkspace {
  return {
    receive: async () => {
      calls.push('receive')
      return script.receive ?? 'ok'
    },
    unpack: async () => {
      calls.push('unpack')
      return script.unpack ?? []
    },
    verify: async () => {
      calls.push('verify')
      return script.verify ?? []
    },
    files: async () => {
      calls.push('files')
      return script.files ?? []
    },
    keep: async () => {
      calls.push('keep')
    },
    dispose: async () => {
      calls.push('dispose')
    },
  }
}

async function mediaSetup() {
  const decksStore = inMemoryDecksStore()
  const now = new Date('2026-12-26T10:00:00Z')
  const sessions = inMemoryPublishSessions()
  const links = inMemoryGithubLinks()
  const decks: PublisherDeps = {
    sessions,
    links,
    store: decksStore,
    ...taggingDeps(),
    index: { upsertDeck: async () => undefined },
    random: (n) => new Uint8Array(randomBytes(n)),
    hash: sha,
    clock: () => now,
  }
  await chooseHandle(decks, 1, 'alice')
  const { deck } = await createDeck(decks, 1, 'verbs', TEST_TAGS)
  const token = await regenerateToken(decks, 1, 'verbs')
  const holdings = fakeHoldings()
  let clock = 0
  const slots = { taken: 0, released: 0, free: true }
  const calls: string[] = []
  let script: ChunkScript = {}
  const deps: MediaDeps<string> = {
    decks,
    holdings: holdings.store,
    blobWindow: async (fn) => {
      calls.push('window(')
      try {
        return await fn()
      } finally {
        calls.push(')window')
      }
    },
    chunk: () => fakeChunk(script, calls),
    uploadRate: windowRateLimiter({ ...MEDIA_UPLOAD_RATE, clock: () => clock }),
    missingRate: windowRateLimiter({ ...MISSING_RATE, clock: () => clock }),
    slot: async () => {
      if (!slots.free) return null
      slots.taken++
      return () => {
        slots.released++
      }
    },
    busyRetryAfter: 30,
  }
  return {
    deck,
    token,
    deps,
    holdings,
    slots,
    calls,
    decksStore,
    script: (next: ChunkScript) => {
      script = next
    },
    advance: (ms: number) => {
      clock += ms
    },
    lastUse: async () => (await decksStore.deckByTokenHash(sha(token)))?.tokenLastUsedAt ?? null,
    links,
    /** An `ens_` token of a verified exchange: the deck linked to its repository, a session open. */
    session: async () => {
      await links.save({
        deck: deck.id,
        installation: 9,
        repositoryId: 555,
        owner: 'octo-author',
        name: 'verbs-deck',
        ownerId: 1000,
        defaultBranch: 'main',
        private: false,
        linkedBy: 1,
        at: now,
      })
      const opened = newPublishToken(decks.random, sha, SESSION_TOKEN_PREFIX)
      await sessions.create({
        deck: deck.id,
        tokenHash: opened.hash,
        jti: 'jti-1',
        expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
        source: {
          repositoryId: 555,
          repository: 'octo-author/verbs-deck',
          private: false,
          sha: 'a'.repeat(40),
          ref: 'refs/heads/main',
          workflowRef: 'octo-author/verbs-deck/.github/workflows/deck.yml@refs/heads/main',
          runUrl: 'https://github.com/octo-author/verbs-deck/actions/runs/777/attempts/1',
        },
      })
      return opened.token
    },
    hide: () => {
      const stored = (decksStore.dump() as { decks: { id: number; status: string }[] }).decks
      const found = stored.find((d) => d.id === deck.id)
      if (found) found.status = 'hidden'
    },
  }
}

const A = { sha256: sha('a'), size: 3 }
const B = { sha256: sha('b'), size: 5 }
const C = { sha256: sha('c'), size: 7 }

void test('missing lists only the sha256s this author does not hold, in the order asked', async () => {
  const ctx = await mediaSetup()
  ctx.holdings.hold(ctx.deck.authorId, B)
  const result = await missingMedia(ctx.deps, {
    token: ctx.token,
    body: async () => ({ media: [C, B, A, C] }),
  })
  assert.equal(result.httpStatus, 200)
  assert.deepEqual(result.body, { missing: [C.sha256, A.sha256] })
  // One query of the author's holdings (which refreshes the lastSeenAt of those held).
  assert.deepEqual(ctx.holdings.heldQueries, [
    { author: ctx.deck.authorId, sha256s: [C.sha256, B.sha256, A.sha256] },
  ])
  assert.ok(await ctx.lastUse(), 'the token use is recorded')
})

void test('missing: a file held only by another author is missing (no existence oracle)', async () => {
  const ctx = await mediaSetup()
  ctx.holdings.hold(ctx.deck.authorId + 1, A)
  const result = await missingMedia(ctx.deps, {
    token: ctx.token,
    body: async () => ({ media: [A] }),
  })
  assert.equal(result.httpStatus, 200)
  assert.deepEqual(result.body, { missing: [A.sha256] })
})

void test('missing: a wrong token 401, a bad body 422 with at most 100 issues, a hidden deck 410', async () => {
  const ctx = await mediaSetup()
  const wrong = await missingMedia(ctx.deps, { token: 'nope', body: async () => ({ media: [] }) })
  assert.equal(wrong.httpStatus, 401)
  const bad = await missingMedia(ctx.deps, {
    token: ctx.token,
    body: async () => ({ media: Array.from({ length: 500 }, () => ({ sha256: 'x', size: 1 })) }),
  })
  assert.equal(bad.httpStatus, 422)
  assert.ok('errors' in bad.body)
  assert.equal(bad.body.errors.length, 100)
  assert.match(bad.body.errors.at(-1)?.message ?? '', /401 more/)
  const notJson = await missingMedia(ctx.deps, { token: ctx.token, body: async () => undefined })
  assert.equal(notJson.httpStatus, 422)
  ctx.hide()
  const hidden = await missingMedia(ctx.deps, {
    token: ctx.token,
    body: async () => ({ media: [] }),
  })
  assert.equal(hidden.httpStatus, 410)
})

/** A POST whose body stream counts the chunks read from it, as the route receives it. */
function countedRequest(text: string) {
  const counter = { pulls: 0 }
  const bytes = new TextEncoder().encode(text)
  const request = new Request('http://hub.test/api/publish-missing', {
    method: 'POST',
    // No queue (highWaterMark 0): a chunk is pulled only when someone reads.
    body: new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          counter.pulls++
          if (counter.pulls === 1) controller.enqueue(bytes)
          else controller.close()
        },
      },
      { highWaterMark: 0 },
    ),
    duplex: 'half',
  } as RequestInit)
  /** Chunks read so far (a function: never narrowed by an earlier assertion). */
  return { request, pulls: () => counter.pulls }
}

void test('missing: a wrong token is 401 and the body is never read, let alone parsed', async () => {
  const ctx = await mediaSetup()
  // The route's own thunk (missing-body.ts), on a body that is not JSON.
  const unread = countedRequest('not json')
  const body = missingQueryBody(unread.request)
  const result = await missingMedia(ctx.deps, { token: 'nope', body })
  assert.equal(result.httpStatus, 401)
  assert.equal(unread.pulls(), 0)
  assert.equal(unread.request.bodyUsed, false)
  // The same with a valid token: the body is read, and refused as not JSON.
  const notJson = await missingMedia(ctx.deps, { token: ctx.token, body })
  assert.equal(notJson.httpStatus, 422)
  assert.ok(unread.pulls() > 0)
  // A valid query is read and answered.
  const good = countedRequest(JSON.stringify({ media: [A] }))
  const answered = await missingMedia(ctx.deps, {
    token: ctx.token,
    body: missingQueryBody(good.request),
  })
  assert.deepEqual(answered.body, { missing: [A.sha256] })
  // Past the limit, after a valid token: the kit's too_large, which the route maps to 413.
  const tooLarge = countedRequest(JSON.stringify({ media: [A, B, C] }))
  await assert.rejects(
    missingMedia(ctx.deps, { token: ctx.token, body: missingQueryBody(tooLarge.request, 16) }),
    (error) => error instanceof RequestError && error.code === 'too_large',
  )
  // A hidden deck is 410, its body unread too.
  ctx.hide()
  const hidden = countedRequest('{}')
  assert.equal(
    (await missingMedia(ctx.deps, { token: ctx.token, body: missingQueryBody(hidden.request) }))
      .httpStatus,
    410,
  )
  assert.equal(hidden.pulls(), 0)
})

void test('missing: the 61st query in 10 minutes is 429 with retryAfter', async () => {
  const ctx = await mediaSetup()
  assert.deepEqual(MISSING_RATE, { limit: 60, windowMs: 600_000 })
  for (let i = 0; i < 60; i++)
    assert.equal(
      (await missingMedia(ctx.deps, { token: ctx.token, body: async () => ({ media: [] }) }))
        .httpStatus,
      200,
    )
  const limited = await missingMedia(ctx.deps, {
    token: ctx.token,
    body: async () => ({ media: [] }),
  })
  assert.equal(limited.httpStatus, 429)
  assert.ok((limited.retryAfter ?? 0) > 0)
})

void test('publish-missing and publish-media accept an ens_ token', async () => {
  const ctx = await mediaSetup()
  const token = await ctx.session()
  ctx.holdings.hold(ctx.deck.authorId, B)
  const missing = await missingMedia(ctx.deps, { token, body: async () => ({ media: [A, B] }) })
  assert.equal(missing.httpStatus, 200)
  assert.deepEqual(missing.body, { missing: [A.sha256] })
  ctx.script({ files: [A, B] })
  const uploaded = await uploadMedia(ctx.deps, { token, archive: 'body' })
  assert.equal(uploaded.httpStatus, 200)
  assert.deepEqual(uploaded.body, { status: 'stored', received: 2, new: 1, errors: [] })
  // The deck token's last use is its own.
  assert.equal(await ctx.lastUse(), null)
  // Once the deck is unlinked, both refuse it as an invalid token, and read nothing.
  await ctx.links.remove(ctx.deck.id)
  const invalid = [{ where: 'token', message: 'Invalid or revoked publish token.' }]
  let read = false
  const refusedMissing = await missingMedia(ctx.deps, {
    token,
    body: async () => {
      read = true
      return { media: [] }
    },
  })
  assert.equal(refusedMissing.httpStatus, 401)
  assert.deepEqual('errors' in refusedMissing.body && refusedMissing.body.errors, invalid)
  assert.equal(read, false)
  const refusedUpload = await uploadMedia(ctx.deps, { token, archive: 'body' })
  assert.equal(refusedUpload.httpStatus, 401)
  assert.deepEqual('errors' in refusedUpload.body && refusedUpload.body.errors, invalid)
})

void test('upload: a valid chunk is stored, then its holdings added, in one blob window', async () => {
  const ctx = await mediaSetup()
  ctx.holdings.hold(ctx.deck.authorId, A)
  ctx.script({ files: [A, B] })
  const result = await uploadMedia(ctx.deps, { token: ctx.token, archive: 'body' })
  assert.equal(result.httpStatus, 200)
  assert.deepEqual(result.body, { status: 'stored', received: 2, new: 1, errors: [] })
  assert.deepEqual(ctx.calls, [
    'receive',
    'unpack',
    'verify',
    'files',
    'window(',
    'keep',
    ')window',
    'dispose',
  ])
  assert.deepEqual(ctx.holdings.added, [[A, B]])
  assert.deepEqual(ctx.slots, { taken: 1, released: 1, free: true })
  assert.ok(await ctx.lastUse(), 'the token use is recorded')
})

void test('upload: an entry whose bytes are not its name is 422, nothing kept nor held', async () => {
  const ctx = await mediaSetup()
  ctx.script({
    files: [A],
    verify: [{ where: A.sha256, message: 'This file is not its name.' }],
  })
  const result = await uploadMedia(ctx.deps, { token: ctx.token, archive: 'body' })
  assert.equal(result.httpStatus, 422)
  assert.equal('errors' in result.body && result.body.errors[0]?.where, A.sha256)
  assert.ok(!ctx.calls.includes('keep'))
  assert.deepEqual(ctx.holdings.added, [])
  assert.equal(ctx.calls.at(-1), 'dispose')
})

void test('upload: a chunk that would pass the author quota is 403, nothing kept', async () => {
  const ctx = await mediaSetup()
  const big = { sha256: sha('big'), size: MAX_AUTHOR_STORED_BYTES - 4 }
  ctx.holdings.hold(ctx.deck.authorId, big)
  // A is held already: only B (5 bytes) counts, and 2 GiB - 4 + 5 is over.
  ctx.holdings.hold(ctx.deck.authorId, A)
  ctx.script({ files: [A, B] })
  const result = await uploadMedia(ctx.deps, { token: ctx.token, archive: 'body' })
  assert.equal(result.httpStatus, 403)
  assert.ok('errors' in result.body)
  assert.equal(result.body.errors[0]?.where, 'quota')
  assert.match(present(result.body.errors[0]).message, /^These media .* per author/)
  assert.ok(!ctx.calls.includes('keep'))
  assert.deepEqual(ctx.holdings.added, [])
  // Within the quota when B is held too.
  ctx.holdings.hold(ctx.deck.authorId, { sha256: sha('big'), size: MAX_AUTHOR_STORED_BYTES - 9 })
  assert.equal((await uploadMedia(ctx.deps, { token: ctx.token, archive: 'body' })).httpStatus, 200)
})

void test('upload: the 31st chunk in 10 minutes is 429 with retryAfter, then accepted again', async () => {
  const ctx = await mediaSetup()
  assert.deepEqual(MEDIA_UPLOAD_RATE, { limit: 30, windowMs: 600_000 })
  for (let i = 0; i < 30; i++)
    assert.equal(
      (await uploadMedia(ctx.deps, { token: ctx.token, archive: 'body' })).httpStatus,
      200,
    )
  const limited = await uploadMedia(ctx.deps, { token: ctx.token, archive: 'body' })
  assert.equal(limited.httpStatus, 429)
  assert.ok('errors' in limited.body)
  assert.equal(limited.body.errors[0]?.where, 'rate')
  assert.ok((limited.retryAfter ?? 0) > 0)
  // The uploads and the "missing" queries have their own windows.
  assert.equal(
    (await missingMedia(ctx.deps, { token: ctx.token, body: async () => ({ media: [] }) }))
      .httpStatus,
    200,
  )
  ctx.advance(MEDIA_UPLOAD_RATE.windowMs)
  assert.equal((await uploadMedia(ctx.deps, { token: ctx.token, archive: 'body' })).httpStatus, 200)
})

void test('upload: 401, 410, 503, 413, 408 and 422 refusals, the slot always given back', async () => {
  const ctx = await mediaSetup()
  const run = () => uploadMedia(ctx.deps, { token: ctx.token, archive: 'body' })
  assert.equal((await uploadMedia(ctx.deps, { token: 'nope', archive: 'body' })).httpStatus, 401)
  ctx.script({ receive: 'too_large' })
  assert.equal((await run()).httpStatus, 413)
  ctx.script({ receive: 'too_slow' })
  assert.equal((await run()).httpStatus, 408)
  ctx.script({ unpack: [{ where: 'archive', message: 'Unexpected "x".' }] })
  const unpacked = await run()
  assert.equal(unpacked.httpStatus, 422)
  assert.equal(ctx.slots.taken, ctx.slots.released)
  ctx.slots.free = false
  const busy = await run()
  assert.equal(busy.httpStatus, 503)
  assert.equal(busy.retryAfter, 30)
  ctx.slots.free = true
  ctx.hide()
  assert.equal((await run()).httpStatus, 410)
  assert.deepEqual(ctx.holdings.added, [])
})

// The media collection (application/media-gc.ts), with a fake database and a fake blob store.

const HOUR = 3_600_000
const DAY = 24 * HOUR
const NOW = new Date('2026-12-26T04:00:00.000Z')
const ago = (ms: number) => new Date(NOW.getTime() - ms)

interface FakeHolding {
  author: number
  sha256: string
  referenced: boolean
  lastSeen: Date
}

/** Holdings, the sha256s of the versions' files maps, and the blob files (sha256 → mtime). */
function gcWorld() {
  const holdings: FakeHolding[] = []
  const inVersions = new Set<string>()
  const files = new Map<string, Date>()
  const removed: string[] = []
  const unusedQueries: string[][] = []
  /** The versions' files the backfill finds without a holding, and the calls in order. */
  const unbackfilled: { author: number; sha256: string }[] = []
  const steps: string[] = []
  const store: GcStore = {
    backfill: async () => {
      steps.push('backfill')
      const inserted = unbackfilled.splice(0)
      for (const { author, sha256 } of inserted)
        holdings.push({ author, sha256, referenced: true, lastSeen: NOW })
      return inserted.length
    },
    deleteStale: async (before) => {
      steps.push('deleteStale')
      const stale = holdings.filter((h) => !h.referenced && h.lastSeen < before)
      for (const gone of stale) holdings.splice(holdings.indexOf(gone), 1)
      return stale.map((h) => h.sha256)
    },
    unused: async (sha256s) => {
      unusedQueries.push([...sha256s])
      return sha256s.filter(
        (sha256) => !holdings.some((h) => h.sha256 === sha256) && !inVersions.has(sha256),
      )
    },
  }
  const blobs: BlobFiles = {
    remove: async (sha256) => {
      removed.push(sha256)
      files.delete(sha256)
    },
    list: async function* () {
      for (const [sha256, mtime] of [...files]) yield { sha256, mtime }
    },
  }
  return {
    holdings,
    inVersions,
    files,
    removed,
    unusedQueries,
    unbackfilled,
    steps,
    /** A holding of `author`, and its blob file written long ago. */
    hold: (author: number, sha256: string, referenced: boolean, lastSeen: Date) => {
      holdings.push({ author, sha256, referenced, lastSeen })
      files.set(sha256, ago(60 * DAY))
    },
    collect: () => collectMedia({ holdings: store, blobs, clock: () => NOW }),
  }
}

void test('gc: an unreferenced holding seen 8 days ago goes, with its blob; one seen 6 days ago stays', async () => {
  const world = gcWorld()
  world.hold(1, sha('old'), false, ago(8 * DAY))
  world.hold(1, sha('recent'), false, ago(6 * DAY))
  assert.deepEqual(await world.collect(), {
    holdingsBackfilled: 0,
    holdingsDeleted: 1,
    blobsDeleted: 1,
    orphansDeleted: 0,
  })
  assert.deepEqual(world.removed, [sha('old')])
  assert.deepEqual(
    world.holdings.map((h) => h.sha256),
    [sha('recent')],
  )
  assert.ok(world.files.has(sha('recent')))
})

void test('gc: the backfill runs first, and a version recorded without holdings keeps its blob', async () => {
  const world = gcWorld()
  // An old container recorded a version during the deploy: its file has no holding yet, and is
  // in no other version map the fake knows of (the backfill is what protects it here).
  world.files.set(sha('recorded by the old container'), ago(2 * DAY))
  world.unbackfilled.push({ author: 1, sha256: sha('recorded by the old container') })
  world.hold(1, sha('old'), false, ago(8 * DAY))
  assert.deepEqual(await world.collect(), {
    holdingsBackfilled: 1,
    holdingsDeleted: 1,
    blobsDeleted: 1,
    orphansDeleted: 0,
  })
  assert.deepEqual(world.steps.slice(0, 2), ['backfill', 'deleteStale'])
  assert.deepEqual(world.removed, [sha('old')])
  assert.ok(world.files.has(sha('recorded by the old container')))
})

void test('gc: the 7-day limit is strict, from the clock', async () => {
  const world = gcWorld()
  world.hold(1, sha('exactly 7 days'), false, ago(HOLDING_TTL_MS))
  world.hold(1, sha('7 days and 1 ms'), false, ago(HOLDING_TTL_MS + 1))
  const counts = await world.collect()
  assert.equal(counts.holdingsDeleted, 1)
  assert.deepEqual(world.removed, [sha('7 days and 1 ms')])
})

void test('gc: a referenced holding older than 30 days is kept, and so is its blob', async () => {
  const world = gcWorld()
  world.hold(1, sha('published'), true, ago(31 * DAY))
  assert.deepEqual(await world.collect(), {
    holdingsBackfilled: 0,
    holdingsDeleted: 0,
    blobsDeleted: 0,
    orphansDeleted: 0,
  })
  assert.deepEqual(world.removed, [])
  assert.equal(world.holdings.length, 1)
})

void test('gc: a blob whose holding expires for author A, but which B holds, is kept', async () => {
  const world = gcWorld()
  world.hold(1, sha('shared'), false, ago(8 * DAY))
  world.hold(2, sha('shared'), false, ago(1 * DAY))
  assert.deepEqual(await world.collect(), {
    holdingsBackfilled: 0,
    holdingsDeleted: 1,
    blobsDeleted: 0,
    orphansDeleted: 0,
  })
  assert.deepEqual(world.removed, [])
  assert.deepEqual(
    world.holdings.map((h) => h.author),
    [2],
  )
})

void test('gc: a blob in a versions.files map is kept, with or without a holding', async () => {
  const world = gcWorld()
  // Its last holding expires, but a version still names it (defensive case).
  world.hold(1, sha('expired, in a version'), false, ago(8 * DAY))
  world.inVersions.add(sha('expired, in a version'))
  // No holding at all, an old file, still in a version.
  world.files.set(sha('no holding, in a version'), ago(60 * DAY))
  world.inVersions.add(sha('no holding, in a version'))
  assert.deepEqual(await world.collect(), {
    holdingsBackfilled: 0,
    holdingsDeleted: 1,
    blobsDeleted: 0,
    orphansDeleted: 0,
  })
  assert.deepEqual(world.removed, [])
})

void test('gc: an orphan blob file 25 hours old is removed, one 23 hours old is kept', async () => {
  const world = gcWorld()
  world.files.set(sha('orphan 25h'), ago(25 * HOUR))
  world.files.set(sha('orphan 23h'), ago(23 * HOUR))
  world.hold(1, sha('held, old file'), false, ago(1 * DAY))
  assert.deepEqual(await world.collect(), {
    holdingsBackfilled: 0,
    holdingsDeleted: 0,
    blobsDeleted: 0,
    orphansDeleted: 1,
  })
  assert.deepEqual(world.removed, [sha('orphan 25h')])
  assert.ok(world.files.has(sha('orphan 23h')))
  assert.ok(world.files.has(sha('held, old file')))
  // The young file was never even asked about.
  assert.ok(!world.unusedQueries.flat().includes(sha('orphan 23h')))
})

void test('gc: the database is asked in batches of 1 000, each sha256 once per step', async () => {
  const world = gcWorld()
  // 2 500 orphans, and one blob whose expired holdings were two authors'.
  for (let i = 0; i < 2500; i++) world.files.set(sha(`orphan ${i}`), ago(2 * DAY))
  world.hold(1, sha('twice'), false, ago(9 * DAY))
  world.hold(2, sha('twice'), false, ago(9 * DAY))
  assert.deepEqual(await world.collect(), {
    holdingsBackfilled: 0,
    holdingsDeleted: 2,
    blobsDeleted: 1,
    orphansDeleted: 2500,
  })
  assert.deepEqual(world.unusedQueries[0], [sha('twice')])
  assert.deepEqual(
    world.unusedQueries.slice(1).map((batch) => batch.length),
    [1000, 1000, 500],
  )
  assert.equal(world.files.size, 0)
})

void test('gc: a failing unlink stops the collection and reaches the job (its retry)', async () => {
  const world = gcWorld()
  world.files.set(sha('orphan'), ago(2 * DAY))
  await assert.rejects(
    collectMedia({
      holdings: {
        backfill: async () => 0,
        deleteStale: async () => [],
        unused: async (s) => [...s],
      },
      blobs: {
        list: async function* () {
          yield { sha256: sha('orphan'), mtime: ago(2 * DAY) }
        },
        remove: async () => {
          throw new Error('EACCES')
        },
      },
      clock: () => NOW,
    }),
    /EACCES/,
  )
})

void test('gc: the daily task decks-media-gc, at 04:00 in the decks queue, retried once', () => {
  const task = decksModule.tasks?.find((t) => t.slug === 'decks-media-gc')
  assert.ok(task)
  assert.equal(MEDIA_GC_TASK, 'decks-media-gc')
  assert.equal(task.retries, 1)
  assert.deepEqual(task.schedule, [{ cron: '0 4 * * *', queue: 'decks' }])
  assert.equal(typeof task.handler, 'function')
})

// The blob store's listing and removal (adapters/files/blob-store.ts), on a real directory.

void test('blob files: lists the blobs with their mtime, skips anything else, removes idempotently', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'gc-blobs-'))
  try {
    const files = blobFiles(dataDir)
    // No blobs directory yet: nothing to list.
    assert.deepEqual(await listed(files), [])
    const one = sha('one')
    const two = sha('two')
    for (const blob of [one, two]) {
      await mkdir(join(dataDir, 'blobs', blob.slice(0, 2)), { recursive: true })
      await writeFile(blobPath(dataDir, blob), blob)
    }
    const old = ago(3 * DAY)
    await utimes(blobPath(dataDir, one), old, old)
    // Not blobs: a bad name, a blob under the wrong prefix, a directory, a stray prefix.
    await writeFile(join(dataDir, 'blobs', one.slice(0, 2), 'notes.txt'), 'x')
    await mkdir(join(dataDir, 'blobs', 'zz'), { recursive: true })
    await writeFile(join(dataDir, 'blobs', 'zz', sha('three')), 'x')
    const misplaced = sha('misplaced')
    const wrongPrefix = misplaced.startsWith('00') ? '01' : '00'
    await mkdir(join(dataDir, 'blobs', wrongPrefix), { recursive: true })
    await writeFile(join(dataDir, 'blobs', wrongPrefix, misplaced), 'x')
    await mkdir(join(dataDir, 'blobs', two.slice(0, 2), sha('a directory')), { recursive: true })
    const seen = await listed(files)
    assert.deepEqual(seen.map((blob) => blob.sha256).sort(), [one, two].sort())
    assert.equal(present(seen.find((blob) => blob.sha256 === one)).mtime.getTime(), old.getTime())
    await files.remove(one)
    await files.remove(one)
    assert.deepEqual(
      (await listed(files)).map((blob) => blob.sha256),
      [two],
    )
    await assert.rejects(files.remove('../../etc/passwd'), /Invalid blob digest/)
  } finally {
    await rm(dataDir, { recursive: true, force: true })
  }
})

async function listed(files: BlobFiles) {
  const out: { sha256: string; mtime: Date }[] = []
  for await (const blob of files.list()) out.push(blob)
  return out
}

// The advisory lock (adapters/payload/blob-lock.ts), on a fake pool: the calls, in order.

function fakePool(fail: { lock?: boolean; unlock?: boolean } = {}) {
  const calls: string[] = []
  let dead = false
  // An EventEmitter, as pg's Client is: an 'error' with no listener throws from emit().
  const client = Object.assign(new EventEmitter(), {
    query: async (text: string, values?: unknown[]) => {
      calls.push(values ? `${text} ${JSON.stringify(values)}` : text)
      if (dead) throw new Error('Connection terminated')
      if (fail.lock && text.includes('_lock')) throw new Error('lock failed')
      if (fail.unlock && text.includes('unlock')) throw new Error('unlock failed')
      return { rows: [] }
    },
    release: (error?: unknown) => {
      calls.push(error ? 'release(destroy)' : 'release')
    },
  })
  const payload = {
    db: {
      pool: {
        connect: async () => {
          calls.push('connect')
          return client
        },
      },
    },
  } as unknown as Payload
  /** The connection drops while the client is idle: pg emits 'error', then every query fails. */
  const drop = () => {
    dead = true
    client.emit('error', new Error('Connection terminated unexpectedly'))
  }
  return { calls, payload, client, drop }
}

void test('blob lock: shared and exclusive session locks on one client, unlocked, released', async () => {
  assert.equal(MEDIA_BLOB_LOCK_KEY, 0x656e6772)
  for (const [mode, lock, unlock] of [
    ['shared', 'pg_advisory_lock_shared', 'pg_advisory_unlock_shared'],
    ['exclusive', 'pg_advisory_lock', 'pg_advisory_unlock'],
  ] as const) {
    const { calls, payload } = fakePool()
    assert.equal(
      await withBlobLock(payload, mode, async () => {
        calls.push('fn')
        return 42
      }),
      42,
    )
    assert.deepEqual(calls, [
      'connect',
      // Only the exclusive mode bounds its wait (lock_timeout), reset before the client is used.
      ...(mode === 'exclusive'
        ? [`SELECT set_config($1, $2, false) ["lock_timeout","${EXCLUSIVE_LOCK_TIMEOUT}"]`]
        : []),
      `SELECT ${lock}($1) [${MEDIA_BLOB_LOCK_KEY}]`,
      ...(mode === 'exclusive' ? ['RESET lock_timeout'] : []),
      'fn',
      `SELECT ${unlock}($1) [${MEDIA_BLOB_LOCK_KEY}]`,
      'release',
    ])
  }
  assert.equal(EXCLUSIVE_LOCK_TIMEOUT, '5min')
})

void test('blob lock: a lost connection while fn runs throws nothing uncaught; the client is destroyed', async () => {
  for (const mode of ['shared', 'exclusive'] as const) {
    const { calls, payload, client, drop } = fakePool()
    assert.equal(
      await withBlobLock(payload, mode, async () => {
        // Without the lock's listener, this emit would throw (an uncaught exception in the server).
        assert.equal(client.listenerCount('error'), 1)
        drop()
        return 'done'
      }),
      'done',
    )
    assert.equal(calls.at(-1), 'release(destroy)')
    assert.equal(client.listenerCount('error'), 0, 'the listener is removed before release')
  }
  {
    // The error of fn is the one the caller gets, not the dead connection's.
    const { payload, drop } = fakePool()
    await assert.rejects(
      withBlobLock(payload, 'exclusive', async () => {
        drop()
        throw new Error('fn failed')
      }),
      /fn failed/,
    )
  }
})

void test('blob lock: a given lock timeout is set in exclusive mode only', async () => {
  const { calls, payload } = fakePool()
  await withBlobLock(payload, 'exclusive', async () => 1, { lockTimeout: '50ms' })
  assert.ok(calls.includes('SELECT set_config($1, $2, false) ["lock_timeout","50ms"]'))
  const shared = fakePool()
  await withBlobLock(shared.payload, 'shared', async () => 1, { lockTimeout: '50ms' })
  assert.ok(!shared.calls.some((call) => call.includes('lock_timeout')))
})

void test('blob lock: a failing fn still unlocks; a failing unlock destroys the client', async () => {
  {
    const { calls, payload } = fakePool()
    await assert.rejects(
      withBlobLock(payload, 'shared', async () => {
        throw new Error('fn failed')
      }),
      /fn failed/,
    )
    assert.deepEqual(calls.slice(-2), [
      `SELECT pg_advisory_unlock_shared($1) [${MEDIA_BLOB_LOCK_KEY}]`,
      'release',
    ])
  }
  {
    // The session ends with the destroyed connection, and Postgres frees its locks.
    const { calls, payload } = fakePool({ unlock: true })
    assert.equal(await withBlobLock(payload, 'exclusive', async () => 'done'), 'done')
    assert.equal(calls.at(-1), 'release(destroy)')
  }
  {
    const { calls, payload } = fakePool({ unlock: true })
    await assert.rejects(
      withBlobLock(payload, 'exclusive', async () => {
        throw new Error('fn failed')
      }),
      /fn failed/,
    )
    assert.equal(calls.at(-1), 'release(destroy)')
  }
  {
    const { calls, payload } = fakePool({ lock: true })
    await assert.rejects(
      withBlobLock(payload, 'shared', async () => 'never'),
      /lock failed/,
    )
    assert.ok(!calls.includes('fn'))
    assert.equal(calls.at(-1), 'release(destroy)')
  }
})
