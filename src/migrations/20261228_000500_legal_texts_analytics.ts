import type { MigrateDownArgs, MigrateUpArgs } from '@payloadcms/db-postgres'
import { replacePlaceholderLegalPages } from '../site/legal-texts'

/**
 * The audience measurement (self-hosted Umami, cookieless) changes the privacy policy: its
 * paragraph replaces « no audience measurement », the purposes name it, and its 25-month retention
 * joins the others. Pages that still hold an earlier version's texts (2026-11-30 to the tags
 * ones), or are empty, get the current ones; a page edited in the administration is left alone.
 * The terms, and their version 2026-12-28, do not change.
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
