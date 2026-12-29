import type { MigrateDownArgs, MigrateUpArgs } from '@payloadcms/db-postgres'

const BACKFILL_TASK = 'decks-note-search-backfill'

/**
 * Data only: the note index (20261231_000000) of the editions published before it existed. The job
 * is only queued here (not again while one waits): the migration runs where the hub's data
 * directory is not set (test runner, ops job), and the task needs it. The web container's job
 * runner (JOBS_AUTORUN, one job a minute on the `decks` queue) runs it; the index only serves the
 * suggestion page, so a failure never stops the deploy and the job's retries carry on.
 */
export async function up({ payload }: MigrateUpArgs): Promise<void> {
  try {
    const waiting = await payload.find({
      collection: 'payload-jobs',
      where: {
        and: [
          { taskSlug: { equals: BACKFILL_TASK } },
          { completedAt: { exists: false } },
          { hasError: { not_equals: true } },
        ],
      },
      limit: 1,
      depth: 0,
    })
    if (waiting.totalDocs === 0)
      await payload.jobs.queue({ task: BACKFILL_TASK, queue: 'decks', input: {} })
    payload.logger.info('Index de recherche des notes : tâche en file.')
  } catch (error) {
    payload.logger.warn(`Index de recherche des notes : tâche non mise en file (${String(error)})`)
  }
}

/** The index is rebuilt by the job and by publishing: going back leaves it in place. */
export function down({ payload }: MigrateDownArgs): Promise<void> {
  payload.logger.info('Index de recherche des notes conservé.')
  return Promise.resolve()
}
