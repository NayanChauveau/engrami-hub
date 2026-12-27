import { HOLDING_TTL_MS } from '../domain/media'

/** A blob file with no holding is swept once it is older than this (24 hours, by its mtime). */
export const ORPHAN_BLOB_AGE_MS = 24 * 3_600_000

/** sha256s per database question: the orphan sweep never holds more than this many in memory. */
export const GC_BATCH = 1000

/** The media holdings, as the collection sees them. */
export interface GcStore {
  /**
   * Gives every file of every version its author's referenced holding where none exists (the
   * migration's backfill, idempotent); returns how many holdings it inserted.
   */
  backfill(): Promise<number>
  /**
   * Deletes the unreferenced holdings last seen before `before`, in one statement, and returns
   * their sha256s (one per deleted row: a file two authors let expire comes twice).
   */
  deleteStale(before: Date): Promise<string[]>
  /** Those of `sha256s` that no holding has and that no `versions.files` map names. */
  unused(sha256s: readonly string[]): Promise<string[]>
}

/** The content-addressed blob files. */
export interface BlobFiles {
  /** Unlinks a blob; one already gone is not an error. */
  remove(sha256: string): Promise<void>
  /** Every blob file, with its modification time, read from the directory as it goes. */
  list(): AsyncIterable<{ sha256: string; mtime: Date }>
}

export interface GcDeps {
  holdings: GcStore
  blobs: BlobFiles
  clock: () => Date
}

export interface GcCounts {
  /** Holdings the backfill inserted: versions recorded without them (an old container's). */
  holdingsBackfilled: number
  holdingsDeleted: number
  blobsDeleted: number
  orphansDeleted: number
}

/**
 * The daily media collection (spec §5). The caller runs it under the exclusive blob lock, so no
 * upload stores a blob or records a holding meanwhile, and every check below stays true until the
 * unlink. 0. The versions without holdings get them: during a deploy, the old container can
 * record a version after the migration's backfill ran, and its files would otherwise look
 * unused. 1. The unreferenced holdings unseen for 7 days go. 2. Their blobs go, unless a holding
 * remains (another author's) or a version names them. 3. The blob files older than 24 hours with
 * no holding and in no version go (left by a crash between `putBlob` and the holding insert).
 * Every unlink is preceded by `unused`, the database's word on that very sha256: when in doubt,
 * the file stays. A failure stops the collection and reaches the job, which retries it.
 */
export async function collectMedia(deps: GcDeps): Promise<GcCounts> {
  const now = deps.clock().getTime()
  const holdingsBackfilled = await deps.holdings.backfill()
  const expired = await deps.holdings.deleteStale(new Date(now - HOLDING_TTL_MS))
  const counts: GcCounts = {
    holdingsBackfilled,
    holdingsDeleted: expired.length,
    blobsDeleted: 0,
    orphansDeleted: 0,
  }
  const distinct = [...new Set(expired)]
  for (let i = 0; i < distinct.length; i += GC_BATCH)
    for (const sha256 of await deps.holdings.unused(distinct.slice(i, i + GC_BATCH))) {
      await deps.blobs.remove(sha256)
      counts.blobsDeleted++
    }
  const cutoff = now - ORPHAN_BLOB_AGE_MS
  let pending: string[] = []
  const sweep = async () => {
    const batch = pending
    pending = []
    for (const sha256 of await deps.holdings.unused(batch)) {
      await deps.blobs.remove(sha256)
      counts.orphansDeleted++
    }
  }
  for await (const blob of deps.blobs.list()) {
    if (blob.mtime.getTime() >= cutoff) continue
    pending.push(blob.sha256)
    if (pending.length >= GC_BATCH) await sweep()
  }
  if (pending.length) await sweep()
  return counts
}
