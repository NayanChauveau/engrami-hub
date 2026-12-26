/**
 * The job queues run from the server's start when JOBS_AUTORUN=true (the web container). Payload
 * creates its crons (`jobs.autoRun` of config.ts) only for a `getPayload({ cron: true })`: its REST
 * API and administration pages ask for it, the site's pages, routes and health checks do not. Without
 * this start, no job ran, scheduled or queued, until someone opened /admin, and none after each new
 * container until the next visit. The instance is Payload's cached one: every later getPayload of the
 * process gets it, crons included.
 */
export interface JobRunnerDeps {
  /** Payload's getPayload with the site's configuration and its crons. */
  start: () => Promise<unknown>
  log: {
    info: (entry: object, message: string) => void
    error: (entry: object, message: string) => void
  }
  /** Runs `again` later, without holding the process open. */
  later: (again: () => void, ms: number) => void
}

/** How long before another try when the database is not there yet (a deploy, a restart). */
export const RETRY_MS = 30_000

/** Starts the crons, and tries again until it can: one failed start must not leave them off. */
export async function startJobRunner(deps: JobRunnerDeps): Promise<void> {
  try {
    await deps.start()
    deps.log.info({ event: 'jobs-autorun' }, 'Tâches planifiées lancées au démarrage')
  } catch (err) {
    deps.log.error(
      { event: 'jobs-autorun', err },
      'Tâches planifiées non lancées, reprise dans 30 s',
    )
    deps.later(() => void startJobRunner(deps), RETRY_MS)
  }
}

/** The server's own start (src/instrumentation.ts): the site's configuration, its logger. */
export async function startSiteJobRunner(): Promise<void> {
  const [{ getPayload }, { default: config }, { logger }] = await Promise.all([
    import('payload'),
    import('@payload-config'),
    import('@/core/logger'),
  ])
  await startJobRunner({
    start: () => getPayload({ config, cron: true }),
    log: logger,
    later: (again, ms) => setTimeout(again, ms).unref(),
  })
}
