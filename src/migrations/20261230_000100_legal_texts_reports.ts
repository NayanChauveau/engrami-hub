import type { MigrateDownArgs, MigrateUpArgs } from '@payloadcms/db-postgres'
import { replacePlaceholderLegalPages } from '../site/legal-texts'

/**
 * The deck reports (« Signaler ce deck ») change the terms and the privacy policy: how to report a
 * deck and what happens then, the sources the first-version review may ask for, and what a report
 * keeps and for how long. Pages that still hold an earlier version's texts, or are empty, get the
 * current ones and the terms' version 2026-12-30; a page edited in the administration is left alone.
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
