import { parseMissingQuery, type MediaRef } from '../domain/media'
import type { RecordId } from '../domain/model'
import type { PublisherDeps } from './decks'
import type { HoldingsStore } from './ports'
import {
  admitPublisher,
  busyResult,
  cappedIssues,
  refused,
  storageRefusal,
  type PublishBody,
  type PublishIssue,
} from './publish'

/**
 * One chunk of media files sent ahead of an edition (`POST /api/publish-media`), in a temporary
 * directory the adapter owns. Called in this order, and `dispose` always last, whatever happened.
 */
export interface MediaChunkWorkspace {
  /** As an edition's: `too_large` past the upload limit, `too_slow` past the deadline. */
  receive(): Promise<'ok' | 'too_large' | 'too_slow'>
  /**
   * Safe extraction, then the layout of a chunk: regular files at the root, each named by a
   * sha256, each within the media file limit.
   */
  unpack(): Promise<PublishIssue[]>
  /** Every file hashed and compared with its name; nothing is stored yet. */
  verify(): Promise<PublishIssue[]>
  /** The verified files, by sha256, in sha256 order. */
  files(): Promise<MediaRef[]>
  /** Stores every file as a blob; throws if a file no longer hashes to its name. */
  keep(): Promise<void>
  dispose(): Promise<void>
}

export interface MediaDeps<Archive> {
  /** As `PublishDeps.decks`: a deck token or a session token admits the request. */
  decks: PublisherDeps
  holdings: HoldingsStore
  /** As `PublishDeps.blobWindow`: from storing blobs to recording their holdings. */
  blobWindow: <T>(fn: () => Promise<T>) => Promise<T>
  chunk: (archive: Archive) => MediaChunkWorkspace
  /** Per deck, `null` or the seconds to wait: media chunks, and "missing" queries. */
  uploadRate: (deck: RecordId) => number | null
  missingRate: (deck: RecordId) => number | null
  /** The publish slots, shared with `publishEdition`. */
  slot: (weight?: 1 | 2) => Promise<(() => void) | null>
  busyRetryAfter: number
}

export interface MissingResult {
  httpStatus: 200 | 401 | 410 | 422 | 429
  body: { missing: string[] } | PublishBody
  retryAfter?: number
}

export interface StoredBody {
  status: 'stored'
  received: number
  new: number
  errors: []
}

export interface UploadResult {
  httpStatus: 200 | 401 | 403 | 408 | 410 | 413 | 422 | 429 | 503
  body: StoredBody | PublishBody
  retryAfter?: number
}

/** At most `MAX_ISSUES` lines: the first ones, then how many more. */
const capped = (issues: readonly PublishIssue[]): PublishIssue[] =>
  cappedIssues(issues, (count) => ({ where: 'media', message: `…and ${count} more errors.` }))

/**
 * `POST /api/publish-missing`: which of the body's `media` (`body` reads and parses it, called
 * once the token passed) the deck's author holds no holding for, in the order asked. It reads
 * only this author's holdings (a file another author holds is missing: there is no existence
 * oracle), and refreshes the lastSeenAt of those they hold.
 */
export async function missingMedia<Archive>(
  deps: MediaDeps<Archive>,
  input: { token: string; body: () => Promise<unknown> },
): Promise<MissingResult> {
  const admitted = await admitPublisher(
    deps.decks,
    input.token,
    deps.missingRate,
    'missing-media queries',
  )
  if (admitted.refusal) return admitted.refusal as MissingResult
  // Read and parsed only for an admitted deck: an anonymous client cannot make the hub buffer or
  // parse 8 MiB.
  const query = parseMissingQuery(await input.body())
  if (!query.ok) return refused(422, capped(query.error)) as MissingResult
  const asked = query.value.map((ref) => ref.sha256)
  const held = asked.length ? await deps.holdings.held(admitted.deck.authorId, asked) : new Set()
  return { httpStatus: 200, body: { missing: asked.filter((sha256) => !held.has(sha256)) } }
}

/**
 * `POST /api/publish-media`: a chunk of media files, each named by its sha256, stored as the
 * author's unreferenced holdings (a later light edition links them). The checks run in the order
 * of the spec and stop at the first refusal; nothing is stored before every file was verified and
 * the quota passed. The workspace is disposed of in every case.
 */
export async function uploadMedia<Archive>(
  deps: MediaDeps<Archive>,
  input: { token: string; archive: Archive },
): Promise<UploadResult> {
  // 1. The token, then the per-deck rate limit. 2. A hidden deck takes nothing.
  const admitted = await admitPublisher(deps.decks, input.token, deps.uploadRate, 'media uploads')
  if (admitted.refusal) return admitted.refusal as UploadResult
  const author = admitted.deck.authorId
  // 3. One of the publish slots.
  const release = await deps.slot()
  if (!release) return busyResult(deps.busyRetryAfter) as UploadResult
  let chunk: MediaChunkWorkspace | null = null
  try {
    chunk = deps.chunk(input.archive)
    // 4. Size of the upload, received in time.
    const received = await chunk.receive()
    if (received === 'too_large')
      return refused(413, [
        { where: 'archive', message: 'The archive is larger than the hub accepts.' },
      ]) as UploadResult
    if (received === 'too_slow')
      return refused(408, [
        {
          where: 'archive',
          message: 'The upload took too long. Check the connection and re-run the workflow.',
        },
      ]) as UploadResult
    // 5. Safe extraction and layout. 6. Every file is its name's content, before anything is kept.
    const unpacked = await chunk.unpack()
    if (unpacked.length) return refused(422, capped(unpacked)) as UploadResult
    const mismatched = await chunk.verify()
    if (mismatched.length) return refused(422, capped(mismatched)) as UploadResult
    const files = await chunk.files()
    // 7. The author's storage quota, counting only the files they do not hold yet.
    const held = files.length
      ? await deps.holdings.held(
          author,
          files.map((file) => file.sha256),
        )
      : new Set<string>()
    const unheld = files
      .filter((file) => !held.has(file.sha256))
      .reduce((total, file) => total + file.size, 0)
    const quota = storageRefusal(await deps.holdings.heldBytes(author), unheld, 'These media')
    if (quota) return refused(403, [quota]) as UploadResult
    // 8. The blobs, then the holdings, where the media collection unlinks no blob.
    const kept = chunk
    const added = await deps.blobWindow(async () => {
      await kept.keep()
      return deps.holdings.addUnreferenced(author, files)
    })
    // 9.
    return {
      httpStatus: 200,
      body: { status: 'stored', received: files.length, new: added, errors: [] },
    }
  } finally {
    try {
      await chunk?.dispose()
    } finally {
      release()
    }
  }
}
