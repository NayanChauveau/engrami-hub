import type { MigrateDownArgs, MigrateUpArgs } from '@payloadcms/db-postgres'
import { replacePlaceholderLegalPages } from '../site/legal-texts'

/**
 * Decks stay published after their author's account is deleted: the terms and the privacy policy
 * say so, and the terms' version moves to 2026-12-26. Pages that still hold an earlier version of
 * the texts, or are empty, get the current ones; a page edited in the administration is left alone.
 */
export async function up({ payload, req }: MigrateUpArgs): Promise<void> {
  const replaced = await replacePlaceholderLegalPages(payload, req)
  payload.logger.info(`Pages légales mises à jour : ${replaced.join(', ') || 'aucune'}`)
}

/** Data only: going back leaves the texts in place. */
export function down({ payload }: MigrateDownArgs): Promise<void> {
  payload.logger.info('Pages légales : textes conservés.')
  return Promise.resolve()
}
