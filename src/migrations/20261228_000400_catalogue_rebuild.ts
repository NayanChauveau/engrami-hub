import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-postgres'

const REBUILD_TASK = 'decks-catalogue-rebuild'

/**
 * Data only: the catalogue read model (catalogue_entries, tag_counts, catalogue_meta) rebuilt at
 * deploy. The rebuild queued by 20261228_000200 waited for Payload's autorun crons, which start
 * only on a request to its REST API or administration (getPayload with `cron: true`), never on the
 * public pages: in production the catalogue stayed empty (26 December 2026). This migration runs
 * that job itself, through Payload's job runner (the module's task, its logs for Grafana), and
 * queues one first when none waits. A failed rebuild stops the deploy, the previous release stays.
 */
export async function up({ db, payload }: MigrateUpArgs): Promise<void> {
  const where = { taskSlug: { equals: REBUILD_TASK } }
  const waiting = await payload.find({
    collection: 'payload-jobs',
    where: { and: [where, { completedAt: { exists: false } }, { hasError: { not_equals: true } }] },
    limit: 1,
    depth: 0,
  })
  if (waiting.totalDocs === 0)
    await payload.jobs.queue({ task: REBUILD_TASK, queue: 'decks', input: {} })
  const { jobStatus } = await payload.jobs.run({ queue: 'decks', where, limit: 10 })
  const results = Object.values(jobStatus ?? {})
  if (results.length === 0 || results.some((result) => result.status !== 'success'))
    throw new Error(`Reconstruction du catalogue : ${JSON.stringify(jobStatus)}`)
  const counted = await db.execute(sql`SELECT count(*)::int AS "n" FROM "catalogue_entries"`)
  payload.logger.info(`Catalogue reconstruit : ${Number(counted.rows[0]?.['n'] ?? 0)} deck(s)`)
}

/** The read model is rebuilt from the collections: going back leaves it in place. */
export function down({ payload }: MigrateDownArgs): Promise<void> {
  payload.logger.info('Catalogue : modèle de lecture conservé.')
  return Promise.resolve()
}
