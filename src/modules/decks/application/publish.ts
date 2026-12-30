import { contentText } from '../domain/content'
import { deckFacts, isEditionCode, type DeckFacts } from '../domain/edition'
import type { MediaRef } from '../domain/media'
import type { Deck, RecordId } from '../domain/model'
import { noteIndexOf, notetypesOf, type IndexedNote } from '../domain/note-index'
import { previewOf, type DeckPreview, type Notetype } from '../domain/preview'
import { MAX_AUTHOR_STORED_BYTES, MAX_PENDING_DECK_VERSIONS } from '../domain/quotas'
import { searchText } from '../domain/search'
import type { Provenance } from '../domain/trusted-publishing'
import { findDeckByToken, recordTokenUse, type PublisherDeps } from './decks'
import type { HoldingsStore } from './ports'

/** One error or refusal, shown line by line by the Engrami Action. */
export interface PublishIssue {
  where: string
  message: string
}

/** Most issues returned for one request; the rest are counted in a last line. */
export const MAX_ISSUES = 100

/** At most `MAX_ISSUES` lines: the first ones, then `more` saying how many were left out. */
export function cappedIssues(
  issues: readonly PublishIssue[],
  more: (count: number) => PublishIssue,
): PublishIssue[] {
  if (issues.length <= MAX_ISSUES) return [...issues]
  return [...issues.slice(0, MAX_ISSUES - 1), more(issues.length - MAX_ISSUES + 1)]
}

/** Files of an edition by relative path (`deck.json`, `media/<file>`). */
export type FileMap = Readonly<Record<string, { sha256: string; size: number }>>

/** A structure change of a notetype present in the previous and the new version. */
export interface NotetypeChange {
  notetype: string
  kind: 'appended_fields' | 'breaking'
  detail: string
}

/**
 * One upload, in a temporary directory the adapter owns. Called in this order, and `dispose`
 * always last, whatever happened.
 */
export interface EditionWorkspace {
  /**
   * Copies the request body into the workspace; more than the upload limit is `too_large`, a body
   * not received in time is `too_slow`.
   */
  receive(): Promise<'ok' | 'too_large' | 'too_slow'>
  /**
   * Safe extraction, then the layout of an edition: `deck.json` and `media/<file>`, nothing else.
   * `edition` is the one of the URL.
   */
  unpack(edition: string): Promise<PublishIssue[]>
  /** Bytes of the unpacked `deck.json` (0 before `unpack` accepted it). */
  deckJsonBytes(): number
  /**
   * A light edition: each `media[]` entry of `deck.json` whose file the archive omits is
   * hard-linked from the blob the author holds into `media/<filename>`. `held` is asked once, with
   * every such sha256. One issue per entry that cannot be linked (an invalid name, checked before
   * anything is created, or a file the author does not hold), at most `MAX_ISSUES`: the edition is
   * then refused. Nothing is done when `media[]` cannot be read: the checker reports it. A held
   * sha256 whose blob file is gone is reported as not held, and passed to `forget` once (all of
   * them together), so that the next "missing" query asks for it again.
   */
  materialize(
    held: (sha256s: string[]) => Promise<Set<string>>,
    forget: (sha256s: string[]) => Promise<void>,
  ): Promise<PublishIssue[]>
  /** `engrami check --non-strict` on the unpacked edition. */
  check(): Promise<PublishIssue[]>
  /** The parsed `deck.json`, once `check` passed (it is not parsed before). */
  deckJson(): Promise<unknown>
  /** Every file of the edition once materialized: those of the archive and the linked ones. */
  files(): Promise<FileMap>
  /** The files that came in the archive (a subset of `files()`). */
  received(): Promise<FileMap>
  /** The notetype changes from the stored `deck.json` with this hash to the new one. */
  compat(previousDeckJsonSha256: string): Promise<NotetypeChange[]>
  /** Stores the files that came in the archive (`received()`), by content. */
  keep(): Promise<void>
  dispose(): Promise<void>
}

export interface PublishedEdition {
  id: RecordId
  latest: {
    id: RecordId
    version: string
    deckJsonSha256: string
    /** What the version gives subscribers (domain/content.ts); `null` before it was recorded. */
    contentSha256: string | null
    /** Whether the version carries the provenance of a verified publish. */
    hasSource: boolean
  } | null
}

export interface StoredVersion {
  id: RecordId
  version: string
  deckJsonSha256: string
  files: FileMap
  /** Whether the version carries the provenance of a verified publish. */
  hasSource: boolean
}

export interface VersionSummary {
  name: string
  description: string | null
  languages: string[]
  license: string | null
  homepage: string | null
  /** The deck's emoji (`deck.icon`), when it has one. */
  icon?: string
  notes: number
  /** Bytes of all the files. */
  size: number
  /** Name and description folded for the catalogue search (domain/search.ts). */
  search: string
}

export interface NewVersion {
  deck: RecordId
  edition: string
  version: string
  summary: VersionSummary
  /** The deck page's preview: a few notes, their notetypes and media (domain/preview.ts). */
  preview: DeckPreview
  /** The notes of the version for the suggestion page's search; they replace the edition's index. */
  notes: IndexedNote[]
  /** The notetypes those notes use, for the suggestion page's card preview. */
  notetypes: Notetype[]
  files: FileMap
  deckJsonSha256: string
  /** sha256 of `contentText` (domain/content.ts): equal for two versions with the same content. */
  contentSha256: string
  /** The latest version the checks compared against (`null`: the edition had none). */
  expectedLatest: RecordId | null
  /** The distinct files of the archive: they become the author's holdings, referenced. */
  received: MediaRef[]
  /** The sha256s linked from the author's holdings (none of `received`): marked referenced. */
  linked: string[]
  /** Where a verified publish (`ens_` token) built it; absent for a publish with a deck token. */
  source?: Provenance
}

export interface PublishStore {
  edition(deck: RecordId, code: string): Promise<PublishedEdition | null>
  version(edition: RecordId, version: string): Promise<StoredVersion | null>
  /**
   * In one transaction that locks the edition row: the edition (created if new), the version, and
   * the edition's latest version, which becomes the new one: the latest is always the version
   * received last, in the order the lock serialises. `receivedAt` is the time the lock was
   * acquired, so the order of reception and of `latestVersion` agree. Nothing is written when the version was
   * already taken (`exists`: a concurrent publish won the unique index), when the edition's
   * latest version is no longer `expectedLatest` (`stale`: another version was recorded since the
   * checks ran), or when a `linked` holding of the author no longer exists (`holding_gone`: the
   * collection removed it). In the same transaction, `received` become holdings of the author and
   * they and `linked` are marked referenced.
   */
  record(version: NewVersion): Promise<'created' | 'exists' | 'stale' | 'holding_gone'>
  /**
   * Adds the provenance of a verified publish to a version that has none, in one conditional
   * write: true when written, false when the version already had a source (the first proof
   * stands) or does not exist.
   */
  attachSource(version: RecordId, source: Provenance): Promise<boolean>
  /** Versions the deck received, all editions together. */
  versionCount(deck: RecordId): Promise<number>
  /** Bytes the author of the deck holds: each distinct sha256 of their holdings once. */
  authorHeldBytes(deck: RecordId): Promise<number>
  /** Bytes of the distinct sha256s of `files` that the author of the deck does not hold. */
  unheldBytes(deck: RecordId, files: FileMap): Promise<number>
}

/**
 * A deck.json over 16 MiB takes both publish slots: measured on a 24 MiB worst case (`[[],[],…]`),
 * the checker takes about 680 MiB and the parse in Node about 850 MiB, so two of them side by side
 * do not fit in the 1.5 GB container (see the limits table of the media spec).
 */
export const EXCLUSIVE_DECK_JSON_BYTES = 16_777_216

export interface PublishDeps<Archive> {
  /** The decks, and what an `ens_` token is checked against (`findDeckByToken`). */
  decks: PublisherDeps
  store: PublishStore
  /** Which files the author holds: a light edition's omitted media are linked from them. */
  holdings: HoldingsStore
  /**
   * Runs `fn`, the work from storing blobs to recording their holdings (`keep` and `record`),
   * where the media collection cannot unlink a blob it relies on.
   */
  blobWindow: <T>(fn: () => Promise<T>) => Promise<T>
  workspace: (archive: Archive) => EditionWorkspace
  /** `null` when the deck may publish now, otherwise the seconds to wait. */
  rateLimit: (deck: RecordId) => number | null
  /**
   * One of the few process-wide publish slots (uploads, extraction and the checker are costly):
   * its release function, or `null` when none freed up in time. A `weight` of 2 takes both slots
   * (see `EXCLUSIVE_DECK_JSON_BYTES`).
   */
  slot: (weight?: 1 | 2) => Promise<(() => void) | null>
  /** Seconds a client should wait after `slot` gave up. */
  busyRetryAfter: number
  clock: () => Date
}

/**
 * `unchanged`: the content equals the edition's latest version (domain/content.ts), under another
 * version stamp; nothing is recorded and `version` is that latest version. A 200 like the others:
 * clients that predate it print the status and succeed.
 */
export type PublishStatus = 'published' | 'already_published' | 'pending_review' | 'unchanged'

/** The JSON body the Engrami Action reads, for successes and refusals alike. */
export interface PublishBody {
  status: PublishStatus | 'rejected'
  version: string
  notes: number
  warnings: string[]
  errors: PublishIssue[]
}

export interface PublishResult {
  httpStatus: 200 | 400 | 401 | 403 | 408 | 409 | 410 | 413 | 422 | 429 | 503
  body: PublishBody
  /** Seconds, with 429 and 503. */
  retryAfter?: number
}

/** A refusal in the Action's shape (also the media routes', application/media.ts). */
export const refused = (
  httpStatus: Exclude<PublishResult['httpStatus'], 200>,
  errors: PublishIssue[],
  facts?: DeckFacts,
): PublishResult => ({
  httpStatus,
  body: {
    status: 'rejected',
    version: facts?.version ?? '',
    notes: facts?.notes ?? 0,
    warnings: [],
    errors,
  },
})

const accepted = (
  status: PublishStatus,
  facts: DeckFacts,
  warnings: string[],
  version = facts.version,
): PublishResult => ({
  httpStatus: 200,
  body: { status, version, notes: facts.notes, warnings, errors: [] },
})

/** Same version, same bytes: the same paths with the same hashes. */
const sameFiles = (a: FileMap, b: FileMap) => {
  const keys = Object.keys(a).sort()
  const other = Object.keys(b).sort()
  return (
    keys.length === other.length &&
    keys.every((key, i) => key === other[i] && a[key]?.sha256 === b[key]?.sha256)
  )
}

/**
 * A verified publish that records no version (the same content is already there) adds its
 * provenance to that version when it has none; a version with a `source` keeps it (the first proof
 * stands), and a publish with the deck's token (`source` null) writes nothing.
 */
async function proveExisting(
  store: PublishStore,
  version: { id: RecordId; hasSource: boolean },
  source: Provenance | null,
): Promise<void> {
  if (source && !version.hasSource) await store.attachSource(version.id, source)
}

const versionTaken = async (
  store: PublishStore,
  facts: DeckFacts,
  existing: StoredVersion,
  files: FileMap,
  source: Provenance | null,
): Promise<PublishResult> => {
  if (!sameFiles(existing.files, files))
    return refused(
      409,
      [
        {
          where: 'deck.version',
          message: `Version "${facts.version}" already exists with different content. Publish the change under a new version.`,
        },
      ],
      facts,
    )
  await proveExisting(store, existing, source)
  return accepted('already_published', facts, [])
}

const gib = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(2)} GiB`

/**
 * Why the author's quotas refuse a new version with these files, or `null`. The bytes count is
 * what the author holds plus the files of the version they do not hold yet.
 */
async function quotaRefusal(
  store: PublishStore,
  deck: { id: RecordId; status: string },
  files: FileMap,
): Promise<PublishIssue | null> {
  if (deck.status === 'pending' && (await store.versionCount(deck.id)) >= MAX_PENDING_DECK_VERSIONS)
    return {
      where: 'quota',
      message: `This deck awaits approval and already has ${MAX_PENDING_DECK_VERSIONS} versions, the most a deck can receive before an administrator reviews it. Wait for the review, then publish again.`,
    }
  return storageRefusal(
    await store.authorHeldBytes(deck.id),
    await store.unheldBytes(deck.id, files),
    'This version',
  )
}

/**
 * Why the author's storage quota refuses `unheld` new bytes on top of the `held` ones, or `null`.
 * `subject` names what would bring them (`This version`, `These media`).
 */
export function storageRefusal(held: number, unheld: number, subject: string): PublishIssue | null {
  if (held + unheld > MAX_AUTHOR_STORED_BYTES)
    return {
      where: 'quota',
      message: `${subject} (${gib(unheld)}) would take your decks past the ${gib(MAX_AUTHOR_STORED_BYTES)} the hub stores per author (${gib(held)} used). Make the deck smaller, or contact the hub's administrator.`,
    }
  return null
}

/** The 503 of a request that found no publish slot in time. */
export const busyResult = (retryAfter: number): PublishResult => ({
  ...refused(503, [
    { where: 'server', message: 'The hub is busy with other publications. Retry shortly.' },
  ]),
  retryAfter,
})

/**
 * The checks every request with a publish token starts with, in this order: the token (401, the
 * same answer whichever check of `findDeckByToken` refused it), the deck's `rateLimit` (429, `what`
 * names the requests counted), a hidden deck (410). A request that passes them gets its deck and
 * the token's `source` (null for a deck token); a deck token (`enk_`) records its last use.
 */
export async function admitPublisher(
  decks: PublisherDeps,
  token: string,
  rateLimit: (deck: RecordId) => number | null,
  what = 'publish requests',
): Promise<
  | { deck: Deck; source: Provenance | null; refusal?: never }
  | { deck?: never; source?: never; refusal: PublishResult }
> {
  const found = await findDeckByToken(decks, token)
  if (!found)
    return {
      refusal: refused(401, [{ where: 'token', message: 'Invalid or revoked publish token.' }]),
    }
  const { deck, source } = found
  const wait = rateLimit(deck.id)
  if (wait !== null)
    return {
      refusal: {
        ...refused(429, [
          { where: 'rate', message: `Too many ${what} for this deck. Retry in ${wait} s.` },
        ]),
        retryAfter: wait,
      },
    }
  if (deck.status === 'hidden')
    return {
      refusal: refused(410, [
        { where: 'deck', message: 'This deck has been removed from the hub.' },
      ]),
    }
  // The deck token's last use: a request that got this far (not rate limited, deck not hidden).
  // A session token is not the deck token: its use leaves that date alone.
  if (!source) await recordTokenUse(decks, deck)
  return { deck, source }
}

/** The distinct files of `received`, and the sha256s of `files` that only linking provided. */
function holdingsMove(files: FileMap, received: FileMap) {
  const refs = new Map<string, MediaRef>()
  for (const file of Object.values(received))
    refs.set(file.sha256, { sha256: file.sha256, size: file.size })
  const linked = new Set<string>()
  for (const file of Object.values(files)) if (!refs.has(file.sha256)) linked.add(file.sha256)
  return { received: [...refs.values()], linked: [...linked] }
}

const breakingMessage = (change: NotetypeChange) =>
  `${change.detail}. A published notetype keeps its structure (fields can only be added at the end): create a new notetype, with a new id, for this change.`

/**
 * Publishes one compiled edition sent by a deck's CI. The checks run in the order of the spec and
 * stop at the first refusal; the workspace is disposed of in every case. A re-run of the same CI
 * job (same version, same files) is `already_published`, even for a pending deck; a new version
 * whose content equals the edition's latest one is `unchanged`, and records nothing.
 */
export async function publishEdition<Archive>(
  deps: PublishDeps<Archive>,
  input: { token: string; edition: string; archive: Archive },
): Promise<PublishResult> {
  // 1. The token, then the per-deck rate limit. 2. A hidden deck takes nothing.
  const admitted = await admitPublisher(deps.decks, input.token, deps.rateLimit)
  if (admitted.refusal) return admitted.refusal
  const { deck, source } = admitted
  if (!isEditionCode(input.edition))
    return refused(422, [{ where: 'edition', message: 'Invalid edition in the URL.' }])

  const busy = () => busyResult(deps.busyRetryAfter)
  let release: (() => void) | null = await deps.slot()
  if (!release) return busy()
  let workspace: EditionWorkspace | null = null
  try {
    workspace = deps.workspace(input.archive)
    // 3. Size of the upload, received in time.
    const received = await workspace.receive()
    if (received === 'too_large')
      return refused(413, [
        { where: 'archive', message: 'The archive is larger than the hub accepts.' },
      ])
    if (received === 'too_slow')
      return refused(408, [
        {
          where: 'archive',
          message: 'The upload took too long. Check the connection and re-run the workflow.',
        },
      ])
    // 4. Safe extraction and layout.
    const unpacked = await workspace.unpack(input.edition)
    if (unpacked.length) return refused(422, unpacked)
    // A light edition: the media it omits are linked from the author's holdings. Before the slot
    // is retaken for a large deck.json: it costs no more memory than unpack (a scan of deck.json,
    // not a parse), and an edition missing files is refused without waiting for both slots.
    const authorId = deck.authorId
    const missing = await workspace.materialize(
      (sha256s) => deps.holdings.held(authorId, sha256s),
      // A holding whose blob is gone: dropped, so "missing" asks for the file again.
      (sha256s) => deps.holdings.forget(authorId, sha256s),
    )
    if (missing.length) return refused(422, missing)
    // A large deck.json takes about 15 times its size in memory in the worst case: it runs alone,
    // on both slots. The size is known only now, so the slot is given back and taken again.
    if (workspace.deckJsonBytes() > EXCLUSIVE_DECK_JSON_BYTES) {
      release()
      release = await deps.slot(2)
      if (!release) return busy()
    }
    // 5. The official checker, non-strict as any consumer.
    const issues = await workspace.check()
    if (issues.length) return refused(422, issues)
    // 6. The deck of the token and the edition of the URL.
    const json = await workspace.deckJson()
    const facts = deckFacts(json)
    if (facts.id !== deck.deckId)
      return refused(
        409,
        [
          {
            where: 'deck.id',
            message: `deck.id "${facts.id}" does not match the deck of this token ("${deck.deckId}").`,
          },
        ],
        facts,
      )
    if (facts.edition !== input.edition)
      return refused(
        409,
        [
          {
            where: 'deck.edition',
            message: `deck.edition "${facts.edition}" does not match the edition of the URL ("${input.edition}").`,
          },
        ],
        facts,
      )
    // 7. "dev" identifies nothing.
    if (facts.version === 'dev')
      return refused(
        422,
        [
          {
            where: 'deck.version',
            message: 'Version "dev" cannot be published: build the deck in CI, which stamps it.',
          },
        ],
        facts,
      )
    const files = await workspace.files()
    const move = holdingsMove(files, await workspace.received())
    const deckJsonSha256 = files['deck.json']?.sha256 ?? ''
    const contentSha256 = deps.decks.hash(contentText(json, files))
    const summary: VersionSummary = {
      name: facts.name,
      description: facts.description,
      languages: facts.languages,
      license: facts.license,
      homepage: facts.homepage,
      ...(facts.icon ? { icon: facts.icon } : {}),
      notes: facts.notes,
      size: Object.values(files).reduce((total, file) => total + file.size, 0),
      search: searchText(facts.name, facts.description),
    }
    const preview = previewOf(json)
    const notes = noteIndexOf(json)
    const notetypes = notetypesOf(json, notes)
    // Steps 8 to 10 run twice at most: when another version of the edition was recorded since
    // step 9 read the latest one, they are judged again against that newer latest version.
    for (let attempt = 0; attempt < 2; attempt++) {
      // 8. A version already received.
      const edition = await deps.store.edition(deck.id, input.edition)
      const existing = edition && (await deps.store.version(edition.id, facts.version))
      if (existing) return await versionTaken(deps.store, facts, existing, files, source)
      // The same content as the latest version under a new stamp (a commit that changed only the
      // README): subscribers would get an empty update. Before the quotas: nothing is stored.
      const latest = edition?.latest
      if (latest?.contentSha256 === contentSha256) {
        await proveExisting(deps.store, latest, source)
        return accepted('unchanged', facts, [], latest.version)
      }
      // The author's quotas, before anything is stored. Two concurrent publishes may both pass
      // at a limit (by one version at most per publish slot).
      const quota = await quotaRefusal(deps.store, deck, files)
      if (quota) return refused(403, [quota], facts)
      // 9. Notetype structure against the latest version of the edition.
      const warnings: string[] = []
      if (edition?.latest) {
        const changes = await workspace.compat(edition.latest.deckJsonSha256)
        const breaking = changes.filter((change) => change.kind === 'breaking')
        if (breaking.length)
          return refused(
            409,
            breaking.map((change) => ({
              where: `notetypes: ${change.notetype}`,
              message: breakingMessage(change),
            })),
            facts,
          )
        for (const change of changes)
          warnings.push(
            `Notetype "${change.notetype}": ${change.detail}. Subscribers will need a full sync.`,
          )
      }
      // 10. Files first (by content, never rewritten), then the records in one transaction that
      // locks the edition and checks its latest version is still the one compared at step 9, both
      // where the media collection unlinks no blob.
      const kept = workspace
      const outcome = await deps.blobWindow(async () => {
        await kept.keep()
        return deps.store.record({
          deck: deck.id,
          edition: input.edition,
          version: facts.version,
          summary,
          preview,
          notes,
          notetypes,
          files,
          deckJsonSha256,
          contentSha256,
          expectedLatest: edition?.latest?.id ?? null,
          ...move,
          ...(source ? { source } : {}),
        })
      })
      if (outcome === 'created') {
        // The new version changes what the catalogue shows (the display edition, name, languages).
        await deps.decks.index.upsertDeck(deck.id)
        return accepted(deck.status === 'pending' ? 'pending_review' : 'published', facts, warnings)
      }
      if (outcome === 'exists') {
        // A concurrent publish of the same version won: judged as a re-run.
        const winner = await deps.store.edition(deck.id, input.edition)
        const stored = winner && (await deps.store.version(winner.id, facts.version))
        if (!stored) throw new Error('Version reported as existing but not found')
        return await versionTaken(deps.store, facts, stored, files, source)
      }
      if (outcome === 'holding_gone')
        return refused(
          409,
          [
            {
              where: 'media',
              message: 'Some media expired while publishing. Re-run the workflow.',
            },
          ],
          facts,
        )
      // 'stale': another version became the latest meanwhile; judged again once.
    }
    return refused(
      409,
      [
        {
          where: 'deck.version',
          message:
            'Other versions of this edition were published at the same time. Retry the publication.',
        },
      ],
      facts,
    )
  } finally {
    try {
      await workspace?.dispose()
    } finally {
      release?.()
    }
  }
}
