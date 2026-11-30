import type { MigrateDownArgs, MigrateUpArgs } from '@payloadcms/db-postgres'
import { replacePlaceholderLegalPages } from '../site/legal-texts'

/**
 * Engrami's legal texts and terms of use over the starter's placeholders; a legal page already
 * edited in the administration is left as it is (src/site/legal-texts.ts).
 */
export async function up({ payload, req }: MigrateUpArgs): Promise<void> {
  const replaced = await replacePlaceholderLegalPages(payload, req)
  payload.logger.info(`Pages légales remplacées : ${replaced.join(', ') || 'aucune'}`)
}

/** Data only: going back leaves the texts in place (they are the site's texts now). */
export function down({ payload }: MigrateDownArgs): Promise<void> {
  payload.logger.info('Pages légales : textes conservés.')
  return Promise.resolve()
}
