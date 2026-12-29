import type { MigrateDownArgs, MigrateUpArgs } from '@payloadcms/db-postgres'
import { replacePlaceholderLegalPages } from '../site/legal-texts'

/**
 * The card suggestions (« Suggérer une correction ») change the privacy policy: the public GitHub
 * issue and what it holds, what is kept for a suggestion and for how long, the abuse report and the
 * blocks. Pages that still hold an earlier version's texts, or are empty, get the current ones; a
 * page edited in the administration is left alone.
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
