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
import { githubConfig } from './application/github'
import { githubLinksUseCases } from './application/github-links'
import { authorSpacePath } from './paths'
import { cardSuggestionsUseCases, suggestionRetention } from './application/card-suggestions'
import { payloadCardSuggestionsStore } from './adapters/payload/card-suggestions-store'
import { payloadSuggestionReportsStore } from './adapters/payload/suggestion-reports-store'
import { suggestionReportNotifier } from './adapters/email/suggestion-report-notice'
import { githubApp } from './adapters/github/app'
import { fakeGitHubFile, fileGitHub } from './adapters/github/fake'
import { githubPrivateKey } from './adapters/github/private-key'
import {
  payloadGithubLinksStore,
  purgeExpiredGithubLinkStates,
} from './adapters/payload/github-links-store'
import { payloadPublishSessionsStore } from './adapters/payload/publish-sessions-store'
import { GITHUB_OIDC_JWKS_URL, githubOidcVerifier } from './adapters/github/oidc'
import { EXCHANGE_RATE, type TrustedPublishingDeps } from './application/trusted-publishing'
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
import { backfillNoteSearch } from './adapters/payload/note-search-backfill'
import { payloadNoteSearchStore } from './adapters/payload/note-search-store'
import { payloadServeStore } from './adapters/payload/serve-store'
import { payloadDecksStore } from './adapters/payload/store'
import { cardRenderer } from './adapters/preview/card-document'
import { pythonChecker } from './adapters/python/checker'
import type { CatalogueDeps } from './application/catalogue'
import { PREVIEW_HEIGHT_SCRIPT } from './application/preview-height'
import type { DecksDeps, OidcVerifier } from './application/ports'
import type { PublisherDeps } from './application/decks'
import type { MediaDeps } from './application/media'
import { EXCLUSIVE_DECK_JSON_BYTES, type PublishDeps } from './application/publish'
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
  .object({
    maxUploadBytes: z.number().int().positive().optional(),
    // The Engrami GitHub App's slug (« Suggérer une correction »); without it the feature is off.
    githubApp: z
      .object({ slug: z.string().min(1) })
      .strict()
      .optional(),
  })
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

/**
 * The decks as the publish routes see them: a deck token, or a session token of verified
 * publishing checked against its session and the deck's link (application/decks.ts).
 */
const publisherDeps = (payload: Payload): PublisherDeps => ({
  ...decksDeps(payload),
  sessions: payloadPublishSessionsStore(payload),
  links: payloadGithubLinksStore(payload, { token: newLinkState, hash: sha256Hex }),
})

export const publishDeps = (payload: Payload): PublishDeps<Upload> => {
  const dataDir = hubDataDir()
  const limit = maxUploadBytes()
  const checker = pythonChecker()
  return {
    decks: publisherDeps(payload),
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
    decks: publisherDeps(payload),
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

/** Fills the note index of the editions published before it existed (module.ts). */
export const NOTE_SEARCH_BACKFILL_TASK = 'decks-note-search-backfill'

export const noteSearchBackfill = (payload: Payload) =>
  backfillNoteSearch(payload, {
    dataDir: hubDataDir(),
    slot: (weight) => publishSlots.acquire(weight),
    exclusiveBytes: EXCLUSIVE_DECK_JSON_BYTES,
    log: (message, data) => {
      logger.warn(data, message)
    },
  })

/** The search over the notes of an edition's latest version. */
export const noteSearch = (payload: Payload) => payloadNoteSearchStore(payload)

let fakeGitHubWarned = false
/** The fake GitHub's file set under production: ignored, said once (never its value). */
const warnIgnoredFakeGitHub = (env: Record<string, string | undefined>) => {
  if (fakeGitHubWarned || env['NODE_ENV'] !== 'production') return
  if (!env['ENGRAMI_FAKE_GITHUB_FILE']?.trim()) return
  fakeGitHubWarned = true
  logger.warn('ENGRAMI_FAKE_GITHUB_FILE est ignorée en production : le faux GitHub est désactivé.')
}

let unreadableKeyLogged = false
/** The App's configuration; an unreadable private key turns the feature off, said once by name. */
const readGitHubConfig = (env: Record<string, string | undefined>, slug: string) => {
  const config = githubConfig(env, slug)
  if (!config) return null
  try {
    return { ...config, privateKey: githubPrivateKey(config.privateKey) }
  } catch (error) {
    if (!unreadableKeyLogged) logger.error((error as Error).message)
    unreadableKeyLogged = true
    return null
  }
}

/**
 * The Engrami GitHub App, or null (the feature is off: no button, no callback) unless the four
 * `DECKS_GITHUB_APP_*` secrets are set and the App's slug is in `modules.decks.githubApp` (the test
 * suite's fake GitHub aside, see `fakeGitHubFile`).
 */
export const githubClient = (env: Record<string, string | undefined> = process.env) => {
  const slug = decksSettings.githubApp?.slug
  const config = slug ? readGitHubConfig(env, slug) : null
  if (config) return githubApp(config)
  // The browser journeys' fake GitHub: only the suite sets the file, never a public production
  // site (fakeGitHubFile: its local build alone), and never beside the real App's secrets.
  const file = fakeGitHubFile(env)
  if (!file) warnIgnoredFakeGitHub(env)
  return file ? fileGitHub(file, env['APP_URL'] ?? '') : null
}

/** A new linking state: 32 random bytes in base64url (only their sha256 is stored). */
const newLinkState = () => randomBytes(32).toString('base64url')

/** Linking a deck to its repository (author space and the App's callback); null when the feature is off. */
export const githubLinks = (payload: Payload, req?: Partial<PayloadRequest>) => {
  const github = githubClient()
  if (!github) return null
  const decksStore = payloadDecksStore(payload, req)
  return githubLinksUseCases({
    store: payloadGithubLinksStore(payload, { token: newLinkState, hash: sha256Hex }, req),
    github,
    owner: async (deck) => {
      const found = await decksStore.deckById(deck)
      return found ? ((await decksStore.authorById(found.authorId))?.customerId ?? null) : null
    },
    now: () => new Date(),
  })
}

/** The stored link of a deck, for the author space (read model; works with the feature off). */
export const githubLinkOf = (payload: Payload, deck: number) =>
  payloadGithubLinksStore(payload, { token: newLinkState, hash: sha256Hex }).forDeck(deck)

/** Whether the edition's latest version carries a verified source (false without a version). */
export const latestHasSource = async (payload: Payload, deck: number, edition: string) =>
  (await payloadPublishStore(payload, () => new Date()).edition(deck, edition))?.latest
    ?.hasSource ?? false

/** Suggestions sent from the whole site: 120 per hour (per process, see rate-limit.ts), a backstop. */
export const CARD_SUGGESTION_TOTAL = { limit: 120, windowMs: 60 * 60 * 1000 }
const cardSuggestionsTotal = windowRateLimiter({ ...CARD_SUGGESTION_TOTAL, clock: Date.now })

/** The daily purge of the suggestions' accounts and old rows (module.ts). */
export const CARD_SUGGESTIONS_PURGE_TASK = 'decks-suggestions-purge'

/**
 * Card suggestions (« Suggérer une correction »): finding a note, sending a suggestion as a GitHub
 * issue, the abuse reports and blocks. Without the GitHub App (the feature is off) a send answers
 * `unavailable`; reports, dismissals and blocks of existing rows still work.
 */
export const cardSuggestions = (payload: Payload, req?: Partial<PayloadRequest>) =>
  cardSuggestionsUseCases({
    store: payloadCardSuggestionsStore(payload, req),
    notes: payloadNoteSearchStore(payload),
    links: payloadGithubLinksStore(payload, { token: newLinkState, hash: sha256Hex }, req),
    github: githubClient() ?? {
      createIssue: () => Promise.resolve({ ok: false, error: 'unavailable' }),
    },
    allow: () => cardSuggestionsTotal('all') === null,
    now: () => new Date(),
    token: newLinkState,
    hash: sha256Hex,
    log: (message, data) => {
      logger.error(data, message)
    },
    notify: suggestionReportNotifier(payload, async (id) => {
      const found = await payloadSuggestionReportsStore(payload).one(id)
      return found && { ...found, deck: found.path }
    }),
    origin: payload.config.serverURL.replace(/\/+$/, ''),
    site: siteConfig.identity.domain,
  })

/** Erases the accounts of old suggestions and deletes the oldest rows, whatever the feature's state. */
export const purgeCardSuggestions = async (
  payload: Payload,
  at = new Date(),
  purgeStates: (payload: Payload, at: Date) => Promise<number> = purgeExpiredGithubLinkStates,
  purgeSessions: (payload: Payload, at: Date) => Promise<number> = (payload, at) =>
    payloadPublishSessionsStore(payload).purgeExpired(at),
) => {
  const purged = await payloadCardSuggestionsStore(payload).purge(suggestionRetention(at))
  // The expired linking states (repository list, customer, deck) go the same day, linking or not,
  // and so do the expired publish sessions of verified publishing.
  await purgeStates(payload, at)
  await purgeSessions(payload, at)
  return purged
}

/**
 * Abuse reports on suggestions accepted per visitor address: 5 per hour; and 60 per hour from
 * everyone, which bounds the editor's e-mails (per process, see rate-limit.ts). No account needed.
 */
export const SUGGESTION_REPORT_RATE = { limit: 5, windowMs: 60 * 60 * 1000 }
export const SUGGESTION_REPORT_TOTAL = { limit: 60, windowMs: 60 * 60 * 1000 }
const suggestionReportsByVisitor = windowRateLimiter({
  ...SUGGESTION_REPORT_RATE,
  clock: Date.now,
})
const suggestionReportsTotal = windowRateLimiter({ ...SUGGESTION_REPORT_TOTAL, clock: Date.now })

/**
 * The visitor's side of « Signaler un abus »: the facts the page shows once the token checks, and
 * the report. Every report attempt counts against the visitor's address, a wrong token included.
 * Showing the page is not counted: the token is 256 random bits, and a wrong one and an unknown
 * id look the same.
 */
export const suggestionReporting = (payload: Payload) => {
  const reports = payloadSuggestionReportsStore(payload)
  const allow = (key: string) =>
    suggestionReportsByVisitor(key) === null && suggestionReportsTotal('all') === null
  return {
    async view(id: number, token: string) {
      return reports.view(id, sha256Hex(token))
    },
    async report(key: string, id: number, token: string, note: string) {
      if (!allow(key)) return { ok: false, error: 'rate_limited' } as const
      return cardSuggestions(payload).report(id, token, note)
    },
  }
}

/** The editor's side: the open reports, and « Ignorer » / « Bloquer » on one of them. */
export const suggestionModeration = (payload: Payload, req?: Partial<PayloadRequest>) => {
  const reports = payloadSuggestionReportsStore(payload, req)
  const use = cardSuggestions(payload, req)
  return {
    queue: () => reports.open(),
    async dismiss(id: number) {
      return (await use.dismiss(id))
        ? ({ ok: true } as const)
        : ({ ok: false, error: 'not_found' } as const)
    },
    /** Blocks the account of the reported suggestion (its other open reports settle with it). */
    async block(id: number, reason: string) {
      const report = await reports.openOne(id)
      if (!report) return { ok: false, error: 'not_found' } as const
      if (report.customer === null) return { ok: false, error: 'no_account' } as const
      return use.block(report.customer, reason)
    },
  }
}
export type SuggestionModeration = ReturnType<typeof suggestionModeration>

/** The JWKS of GitHub's OIDC issuer: a plain request, 5 s at most, no redirect followed. */
const fetchGithubJwks = async (): Promise<unknown> => {
  const response = await fetch(GITHUB_OIDC_JWKS_URL, {
    redirect: 'error',
    signal: AbortSignal.timeout(5_000),
    headers: { accept: 'application/json' },
  })
  if (!response.ok) throw new Error(`GitHub's JWKS answered ${String(response.status)}`)
  return response.json()
}

// Per process: the verifier keeps GitHub's keys cached, for the hub's own origin.
let oidcVerifier: { audience: string; verifier: OidcVerifier } | null = null
/** The verifier of GitHub Actions OIDC tokens minted for this hub (`aud`: its public origin). */
const githubOidc = (payload: Payload): OidcVerifier => {
  const audience = new URL(payload.config.serverURL).origin
  if (oidcVerifier?.audience !== audience)
    oidcVerifier = {
      audience,
      verifier: githubOidcVerifier({ audience, fetchJwks: fetchGithubJwks, now: Date.now }),
    }
  return oidcVerifier.verifier
}

const exchangeLimiter = windowRateLimiter({ ...EXCHANGE_RATE, clock: () => Date.now() })

/** Trading a GitHub Actions OIDC token for an `ens_` publish token (`POST /api/publish-token`). */
export const trustedPublishingDeps = (payload: Payload): TrustedPublishingDeps => ({
  verifier: githubOidc(payload),
  links: payloadGithubLinksStore(payload, { token: newLinkState, hash: sha256Hex }),
  sessions: payloadPublishSessionsStore(payload),
  random: (n) => new Uint8Array(randomBytes(n)),
  hash: sha256Hex,
  clock: () => new Date(),
  rateLimit: exchangeLimiter,
  // The repository id and the deck only (application/trusted-publishing.ts).
  log: (message, data) => {
    logger.info(data, message)
  },
  authorSpaceUrl: `${new URL(payload.config.serverURL).origin}${authorSpacePath('en')}`,
})
