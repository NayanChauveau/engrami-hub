import { deviceUseCases } from './application/devices'
import { followsUseCases } from './application/follows'
import { payloadFollowsStore } from './adapters/payload/follows-store'
import { payloadDeckRatingFacts } from './adapters/payload/deck-rating-facts'
import { payloadRatingsStore } from './adapters/payload/ratings-store'
import { payloadStatsStore } from './adapters/payload/stats-store'
import { payloadTagsStore } from './adapters/payload/tags-store'
import { forgiving, type CatalogueWrites } from './application/catalogue-index'
import { payloadCatalogueIndex } from './adapters/payload/catalogue-index'
import { PROPOSAL_RATE, tagsUseCases } from './application/tags'
import { deckRatingSubjects } from './application/deck-ratings'
import { ratingsUseCases } from './application/ratings'
import { deckReportsUseCases } from './application/deck-reports'
import { hideDeck } from './application/review'
import { payloadDeckReportsStore } from './adapters/payload/deck-reports-store'
import { deckReportNotifier } from './adapters/email/deck-report-notice'
import { payloadDevicesStore } from './adapters/payload/devices-store'
import { createHash, randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import type { Payload, PayloadRequest } from 'payload'
import '@/core/zod'
import { z } from 'zod'
import siteConfig from '../../../site.config.json'
import { logger } from '@/core/logger'
import {
  deckStatsCounter,
  startDeckStatsFlush,
  type DeckStatsCounter,
} from './adapters/stats/counter'
import type { FetchCount, StatsDeps, StatsStore } from './application/stats'
import { mediaChunkWorkspace } from './adapters/files/media-chunk'
import { editionWorkspace, type Upload } from './adapters/files/workspace'
import { windowRateLimiter } from './adapters/http/rate-limit'
import { semaphore } from './adapters/http/semaphore'
import { payloadCatalogueStore } from './adapters/payload/catalogue-store'
import { payloadGcStore, payloadHoldingsStore } from './adapters/payload/holdings-store'
import { withBlobLock } from './adapters/payload/blob-lock'
import { blobFiles } from './adapters/files/blob-store'
import { collectMedia, type GcCounts } from './application/media-gc'
import { payloadPublishStore } from './adapters/payload/publish-store'
import { payloadServeStore } from './adapters/payload/serve-store'
import { payloadDecksStore } from './adapters/payload/store'
import { cardRenderer } from './adapters/preview/card-document'
import { pythonChecker } from './adapters/python/checker'
import type { CatalogueDeps } from './application/catalogue'
import { PREVIEW_HEIGHT_SCRIPT } from './application/preview-height'
import type { DecksDeps } from './application/ports'
import type { MediaDeps } from './application/media'
import type { PublishDeps } from './application/publish'
import type { ServeDeps } from './application/serve'

/** sha256 of a string's UTF-8 bytes, in lowercase hexadecimal (the stored token hash). */
export const sha256Hex = (text: string): string =>
  createHash('sha256').update(text, 'utf8').digest('hex')

/**
 * The only place that ties the decks use cases to their adapters. With `req`, the store joins that
 * request's transaction (hooks and admin endpoints).
 */
export const decksDeps = (payload: Payload, req?: Partial<PayloadRequest>): DecksDeps => ({
  store: payloadDecksStore(payload, req),
  random: (n) => new Uint8Array(randomBytes(n)),
  hash: sha256Hex,
  clock: () => new Date(),
  tags: payloadTagsStore(payload, req),
  index: catalogueIndex(payload, req),
})

/**
 * The catalogue's read model for the scheduled tasks: not forgiving, a failure reaches the job
 * (and its retry).
 */
export const catalogueMaintenance = (payload: Payload) => payloadCatalogueIndex(payload)

/**
 * The catalogue's read model, for the write paths. A failure is logged with the deck id (never a
 * token) and does not reach the caller: the user's action stands and the hourly repair rewrites
 * the row. With `req`, the row is written in that request's transaction (inside a savepoint, so a
 * failed write does not abort the transaction): it commits or rolls back with the change that
 * caused it, and never shows uncommitted data.
 */
export const catalogueIndex = (payload: Payload, req?: Partial<PayloadRequest>): CatalogueWrites =>
  forgiving(payloadCatalogueIndex(payload, req), (error, deck) => {
    logger.error({ err: error, deck }, 'catalogue: could not update the deck row')
  })

// Per process, in memory: a restart or a second container starts again from zero.
const proposalWrites = windowRateLimiter({ ...PROPOSAL_RATE, clock: Date.now })

/** The job that applies a merge or a ban to the tag's decks (module.ts). */
export const TAG_REWRITE_TASK = 'decks-tag-rewrite'

/** Decks rewritten per transaction by that job. */
export const TAG_REWRITE_BATCH = 500

/** Tags on decks: the author's, the followers' proposals, and the administrators' moderation. */
export const tags = (payload: Payload, req?: Partial<PayloadRequest>) =>
  tagsUseCases({
    store: payloadTagsStore(payload, req),
    decks: payloadDecksStore(payload, req),
    index: catalogueIndex(payload, req),
    proposalRate: (customerId) => proposalWrites(customerId),
    // In the request's transaction: the job exists if and only if the decision is committed.
    queueRewrite: async (tag) => {
      await payload.jobs.queue({
        task: TAG_REWRITE_TASK,
        input: { tag },
        queue: 'decks',
        ...(req ? { req: req as PayloadRequest } : {}),
      })
    },
  })

/**
 * Applies a merge or a ban to the tag's decks, `batch` decks per transaction, until none is left.
 * Each batch commits on its own: a failed run resumes where it stopped, and a run with nothing left
 * changes nothing.
 */
export async function rewriteTagDecks(
  payload: Payload,
  tag: number,
  batch = TAG_REWRITE_BATCH,
): Promise<number> {
  let total = 0
  for (;;) {
    const transactionID = await payload.db.beginTransaction()
    if (transactionID === null) throw new Error('Rewriting tags needs database transactions')
    let changed: number
    try {
      changed = await tags(payload, { transactionID }).rewriteBatch(tag, batch)
      await payload.db.commitTransaction(transactionID)
    } catch (error) {
      await payload.db.rollbackTransaction(transactionID)
      throw error
    }
    if (changed === 0) return total
    total += changed
  }
}

/** The spec's practical upload limit: 100 MB compressed, below the format's 500 MiB. */
export const DEFAULT_MAX_UPLOAD_BYTES = 104_857_600

/**
 * The largest archive accepted: `HUB_MAX_UPLOAD_BYTES` when set (a positive integer), otherwise
 * `modules.decks.maxUploadBytes` of site.config.json, otherwise 100 MB.
 */
export function maxUploadBytes(env: Record<string, string | undefined> = process.env): number {
  const raw = env['HUB_MAX_UPLOAD_BYTES']
  if (raw) {
    const value = Number(raw)
    if (!Number.isSafeInteger(value) || value <= 0)
      throw new Error('HUB_MAX_UPLOAD_BYTES must be a positive integer')
    return value
  }
  return decksSettings.maxUploadBytes ?? DEFAULT_MAX_UPLOAD_BYTES
}

/**
 * This module's own settings, `modules.decks` of site.config.json: the kit's schema of the file
 * (src/core/site.ts) knows only its own modules and drops the others' keys, so the module reads and
 * checks its part of the file itself.
 */
const decksSettings = z
  .object({ maxUploadBytes: z.number().int().positive().optional() })
  .strict()
  .parse((siteConfig.modules as Record<string, unknown>)['decks'] ?? {})

/**
 * The hub's files (`/data/hub` in the image): blobs, and the temporary upload directories. Made
 * absolute (`storage/hub` in .env.example), so that every path built from it, and stripped from
 * the checker's messages, has one spelling.
 */
export function hubDataDir(env: Record<string, string | undefined> = process.env): string {
  const dir = env['HUB_DATA_DIR']
  if (!dir) throw new Error('HUB_DATA_DIR is not set')
  return resolve(dir)
}

/**
 * Publish requests accepted per deck: 120 per 10 minutes (per process, see rate-limit.ts). A light
 * edition costs one checker run, and the publish slots still bound the load.
 */
export const PUBLISH_RATE = { limit: 120, windowMs: 10 * 60 * 1000 }
const publishLimiter = windowRateLimiter({ ...PUBLISH_RATE, clock: () => Date.now() })

/**
 * Publications processed at once in this process (upload, extraction, checker, records): each may
 * hold up to 500 MiB of disk and a Python process. Others wait up to 30 s, then get 503.
 */
export const PUBLISH_CONCURRENCY = { max: 2, waitMs: 30_000 }
const publishSlots = semaphore(PUBLISH_CONCURRENCY)

export const publishDeps = (payload: Payload): PublishDeps<Upload> => {
  const dataDir = hubDataDir()
  const limit = maxUploadBytes()
  const checker = pythonChecker()
  return {
    decks: decksDeps(payload),
    store: payloadPublishStore(payload, () => new Date()),
    holdings: payloadHoldingsStore(payload),
    // keep() and record() under the shared blob lock: the media collection unlinks nothing meanwhile.
    blobWindow: (fn) => withBlobLock(payload, 'shared', fn),
    workspace: (upload) => editionWorkspace({ dataDir, maxUploadBytes: limit, upload, checker }),
    rateLimit: publishLimiter,
    slot: (weight) => publishSlots.acquire(weight),
    busyRetryAfter: PUBLISH_CONCURRENCY.waitMs / 1000,
    clock: () => new Date(),
  }
}

/** Media chunks accepted per deck (`POST /api/publish-media`): 30 per 10 minutes, per process. */
export const MEDIA_UPLOAD_RATE = { limit: 30, windowMs: 10 * 60 * 1000 }
const mediaUploadLimiter = windowRateLimiter({ ...MEDIA_UPLOAD_RATE, clock: () => Date.now() })

/** "Missing" queries accepted per deck (`POST /api/publish-missing`): 60 per 10 minutes. */
export const MISSING_RATE = { limit: 60, windowMs: 10 * 60 * 1000 }
const missingLimiter = windowRateLimiter({ ...MISSING_RATE, clock: () => Date.now() })

/** Media sent ahead of an edition: on the publish slots, with the same upload limit. */
export const mediaDeps = (payload: Payload): MediaDeps<Upload> => {
  const dataDir = hubDataDir()
  const limit = maxUploadBytes()
  return {
    decks: decksDeps(payload),
    holdings: payloadHoldingsStore(payload),
    // keep() and the holdings' insert under the shared blob lock, as for an edition.
    blobWindow: (fn) => withBlobLock(payload, 'shared', fn),
    chunk: (upload) => mediaChunkWorkspace({ dataDir, maxUploadBytes: limit, upload }),
    uploadRate: mediaUploadLimiter,
    missingRate: missingLimiter,
    slot: (weight) => publishSlots.acquire(weight),
    busyRetryAfter: PUBLISH_CONCURRENCY.waitMs / 1000,
  }
}

/** The daily media collection's job (module.ts). */
export const MEDIA_GC_TASK = 'decks-media-gc'

/**
 * The media collection, entirely under the exclusive blob lock: uploads and publishes wait at
 * their blob window meanwhile (once a day, at 04:00 UTC). Its counts are logged and returned,
 * with how long it held the lock (`lockMs`, logged only).
 */
export async function collectMediaNow(payload: Payload): Promise<GcCounts> {
  const blobs = blobFiles(hubDataDir())
  let lockMs = 0
  const counts = await withBlobLock(payload, 'exclusive', async () => {
    const start = performance.now()
    try {
      return await collectMedia({
        holdings: payloadGcStore(payload),
        blobs,
        clock: () => new Date(),
      })
    } finally {
      lockMs = Math.round(performance.now() - start)
    }
  })
  logger.info({ ...counts, lockMs }, 'media collection: done')
  return counts
}

/** Serving published decks (`/d/<handle>/<deck-id>/…`): public reads, hashed index.json. */
export const serveDeps = (payload: Payload): ServeDeps => ({
  store: payloadServeStore(payload),
  hash: sha256Hex,
  count: deckFetchCounter(payload),
  clock: () => new Date(),
})

/** The CSP source of the preview document's height script, computed once. */
export const PREVIEW_SCRIPT_HASH = `sha256-${createHash('sha256').update(PREVIEW_HEIGHT_SCRIPT, 'utf8').digest('base64')}`

const STATS_KEY = Symbol.for('engrami.deckStats')
const DEFAULT_FLUSH_MS = 60_000

/** `DECK_STATS_FLUSH_MS` when it is a positive integer, otherwise 60 s. */
export function statsFlushMs(env: Record<string, string | undefined> = process.env): number {
  const configured = Number(env['DECK_STATS_FLUSH_MS'])
  return Number.isSafeInteger(configured) && configured > 0 ? configured : DEFAULT_FLUSH_MS
}

interface SharedStats {
  counter: DeckStatsCounter
  /** The latest caller's payload: the flush writes with it, never with a stale first one. */
  payload: Payload
}

/**
 * Counts deck.json requests in one counter per process (dev reloads and duplicate bundles share
 * it through `globalThis`). The first call starts its flush every `DECK_STATS_FLUSH_MS` (a positive
 * integer, otherwise 60 s) and on SIGTERM / SIGINT. Nothing is written by a request. Every call
 * hands its payload to the shared counter, whose writes use the latest one.
 */
export function deckFetchCounter(
  payload: Payload,
  env: Record<string, string | undefined> = process.env,
  deps: {
    start?: typeof startDeckStatsFlush
    store?: (payload: Payload) => Pick<StatsStore, 'add'>
  } = {},
): (hit: FetchCount) => void {
  const shared = globalThis as unknown as Record<symbol, SharedStats | undefined>
  let state = shared[STATS_KEY]
  if (state) state.payload = payload
  else {
    const created: SharedStats = {
      payload,
      counter: deckStatsCounter({
        write: async (rows) => {
          await (deps.store ?? payloadStatsStore)(created.payload).add(rows)
        },
        warn: (err, pending) => {
          logger.warn({ err, pending }, 'deck_stats_flush_failed')
        },
      }),
    }
    shared[STATS_KEY] = created
    state = created
    ;(deps.start ?? startDeckStatsFlush)(created.counter, {
      intervalMs: statsFlushMs(env),
      onSignal: true,
    })
  }
  const target = state.counter
  return (hit) => {
    target.add(hit)
  }
}

/** The public catalogue, deck pages and card previews: absolute addresses on `serverURL`. */
export const catalogueDeps = (payload: Payload): CatalogueDeps => ({
  store: payloadCatalogueStore(payload),
  index: payloadCatalogueIndex(payload),
  tags: payloadTagsStore(payload),
  origin: payload.config.serverURL,
  renderCard: cardRenderer(PREVIEW_SCRIPT_HASH),
})

/** Device grants and profile tokens; the account extension supplies the author's display name. */
export const devices = (payload: Payload, req?: Partial<PayloadRequest>) =>
  deviceUseCases({
    store: payloadDevicesStore(payload, req),
    now: () => new Date(),
    random: randomBytes,
    hash: sha256Hex,
    displayName: async (customerId) =>
      // The author's handle, once chosen (as the account extension names the visitor).
      (await payloadDecksStore(payload).authorOfCustomer(customerId))?.handle ??
      (
        await payload.findByID({
          collection: 'customers',
          id: customerId,
          depth: 0,
          overrideAccess: true,
        })
      ).email,
  })

/** Visitors' followed editions, by their add-on address on `serverURL`. */
export const follows = (payload: Payload, req?: Partial<PayloadRequest>) =>
  followsUseCases({
    store: payloadFollowsStore(payload, req),
    origin: payload.config.serverURL,
    hash: sha256Hex,
    now: () => new Date(),
    index: catalogueIndex(payload, req),
  })

/** Rating writes (a rating, an answer, a report) accepted per account: 20 per 10 minutes. */
export const RATING_WRITES = { limit: 20, windowMs: 10 * 60 * 1000 }
// Per process, in memory: a restart or a second container starts again from zero.
const ratingWrites = windowRateLimiter({ ...RATING_WRITES, clock: Date.now })

/** What the ratings need to know of decks: status, owner, followers, public names and paths. */
export const deckRatingFacts = (payload: Payload, req?: Partial<PayloadRequest>) =>
  payloadDeckRatingFacts(payload, req)

/** Ratings of decks (« Avis »): the generic rules over decks as subjects. */
export const ratings = (payload: Payload, req?: Partial<PayloadRequest>) =>
  ratingsUseCases({
    store: payloadRatingsStore(payload, req),
    subjects: deckRatingSubjects(deckRatingFacts(payload, req)),
    allowWrite: (person) => ratingWrites(person) === null,
    now: () => new Date(),
    changed: (subject) => catalogueIndex(payload, req).upsertDeck(subject),
  })

/**
 * Deck reports accepted per visitor address: 5 per hour; and 60 per hour from everyone, which
 * bounds the editor's e-mails (per process, see rate-limit.ts). Nobody needs an account to report.
 */
export const DECK_REPORT_RATE = { limit: 5, windowMs: 60 * 60 * 1000 }
export const DECK_REPORT_TOTAL = { limit: 60, windowMs: 60 * 60 * 1000 }
const deckReportsByVisitor = windowRateLimiter({ ...DECK_REPORT_RATE, clock: Date.now })
const deckReportsTotal = windowRateLimiter({ ...DECK_REPORT_TOTAL, clock: Date.now })

/** Deck reports (« Signaler ce deck »): the editor's queue, hide and dismiss, the purge. */
export const deckReports = (payload: Payload, req?: Partial<PayloadRequest>) => {
  const facts = deckRatingFacts(payload, req)
  return deckReportsUseCases({
    store: payloadDeckReportsStore(payload, req),
    decks: {
      status: async (deck) => (await facts.deck(deck))?.status ?? null,
      hide: async (deck, reason) => {
        await hideDeck(decksDeps(payload, req), deck, reason)
      },
    },
    allow: (key) => deckReportsByVisitor(key) === null && deckReportsTotal('all') === null,
    now: () => new Date(),
    notify: deckReportNotifier(
      payload,
      async (deck) => (await facts.paths([deck])).get(deck) ?? null,
    ),
  })
}

/** The daily purge of the deck reports' contacts and old settled reports (module.ts). */
export const DECK_REPORTS_PURGE_TASK = 'decks-reports-purge'

const codeAttempts = windowRateLimiter({ limit: 30, windowMs: 60_000, clock: Date.now })
export const deviceCodeAttempt = (identity: string): boolean => codeAttempts(identity) === null

/** The deck statistics' store (the flush, the nightly snapshot, the author's numbers). */
export const statsStore = (payload: Payload, req?: Partial<PayloadRequest>) =>
  payloadStatsStore(payload, req)

/** The author's statistics of a deck: its store, its visible ratings' summary and the clock. */
export const statsDeps = (payload: Payload): StatsDeps => ({
  store: statsStore(payload),
  ratings: (deck) => payloadRatingsStore(payload).summary(deck),
  clock: () => new Date(),
})
