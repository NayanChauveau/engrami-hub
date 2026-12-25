import type { MigrateDownArgs, MigrateUpArgs } from '@payloadcms/db-postgres'
import { replacePlaceholderLegalPages } from '../site/legal-texts'

/**
 * Sign-in with Google adds a paragraph to the privacy policy. Pages that still hold an earlier
 * version's texts (2026-11-30, 2026-12-24, 2026-12-26 or 2026-12-27), or are empty, get the current
 * ones; a page edited in the administration is left alone. The terms do not change.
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
