import type { Logger } from 'pino'
import { logger } from '@/core/logger'
import type { DeckStats } from '../application/stats'

/**
 * The statistics of the author's page, or `null` when they cannot be read: the rest of the page
 * (status, editions, token) must not depend on them. The failure is logged, with no author data.
 */
export async function statsOrNull(
  load: () => Promise<DeckStats>,
  log: Pick<Logger, 'error'> = logger,
): Promise<DeckStats | null> {
  try {
    return await load()
  } catch (error) {
    log.error({ err: error }, 'deck_stats_failed')
    return null
  }
}
