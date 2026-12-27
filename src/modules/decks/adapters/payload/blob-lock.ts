import type { Payload } from 'payload'
import { logger } from '@/core/logger'

/** The advisory lock key of the blob store ("engr" in ASCII). */
export const MEDIA_BLOB_LOCK_KEY = 0x656e6772

const STATEMENTS = {
  shared: {
    lock: 'SELECT pg_advisory_lock_shared($1)',
    unlock: 'SELECT pg_advisory_unlock_shared($1)',
  },
  exclusive: { lock: 'SELECT pg_advisory_lock($1)', unlock: 'SELECT pg_advisory_unlock($1)' },
} as const

/** How long the media collection waits for the exclusive lock before its run fails (and is retried). */
export const EXCLUSIVE_LOCK_TIMEOUT = '5min'

/**
 * Runs `fn` under the blob store's advisory lock: uploads take it shared, from `putBlob` (or the
 * hard link) to the holding write, and the media collection takes it exclusive (spec §5). These are
 * session locks, held across file I/O outside any transaction, so they live on a dedicated client
 * of Payload's pool, never on a transaction's. The client is always released: when the unlock
 * fails, it is destroyed instead, and Postgres frees a session's locks when its connection ends
 * (a dropped connection too).
 *
 * The exclusive mode waits at most `lockTimeout` (Postgres's `lock_timeout`, which applies to
 * advisory locks; `EXCLUSIVE_LOCK_TIMEOUT` by default): a publish window that hangs fails the
 * collection's run instead of stalling it, and every upload queued behind it. The shared mode
 * waits as before.
 *
 * The kit's `src/core/payload/locks.ts` is about Payload's document locks, not advisory locks: it
 * offers nothing this helper could move onto.
 */
export async function withBlobLock<T>(
  payload: Payload,
  mode: 'shared' | 'exclusive',
  fn: () => Promise<T>,
  options: { lockTimeout?: string } = {},
): Promise<T> {
  const statements = STATEMENTS[mode]
  const client = await payload.db.pool.connect()
  let broken: unknown
  // pg-pool drops its idle 'error' listener on checkout: without this one, a connection lost while
  // the client sits idle (during fn, or while waiting for the lock) would be an uncaught exception.
  // The next query then fails on the dead client, and the client is destroyed below.
  const onError = (error: unknown) => {
    broken ??= error
    logger.warn({ err: error, mode }, 'media: blob lock connection lost')
  }
  client.on('error', onError)
  try {
    try {
      if (mode === 'exclusive') {
        await client.query('SELECT set_config($1, $2, false)', [
          'lock_timeout',
          options.lockTimeout ?? EXCLUSIVE_LOCK_TIMEOUT,
        ])
        try {
          await client.query(statements.lock, [MEDIA_BLOB_LOCK_KEY])
        } finally {
          // The client goes back to the pool: its other users keep the default.
          await client.query('RESET lock_timeout')
        }
      } else await client.query(statements.lock, [MEDIA_BLOB_LOCK_KEY])
    } catch (error) {
      broken ??= error
      throw error
    }
    try {
      return await fn()
    } finally {
      try {
        await client.query(statements.unlock, [MEDIA_BLOB_LOCK_KEY])
      } catch (error) {
        // Not thrown: destroying the client ends the session, which frees the lock.
        broken ??= error
        logger.warn({ err: error, mode }, 'media: blob lock not released, connection dropped')
      }
    }
  } finally {
    client.removeListener('error', onError)
    client.release(broken === undefined ? undefined : true)
  }
}
