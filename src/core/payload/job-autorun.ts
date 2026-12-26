/**
 * The job queues run from the server's start when JOBS_AUTORUN=true (the web container). Payload
 * creates its crons (`jobs.autoRun` of config.ts) only for a `getPayload({ cron: true })`: its REST
 * API and administration pages ask for it, the site's pages do not. Without a start, no job ran,
 * scheduled or queued, until someone opened /admin, and none after each new container until the
 * next visit.
 *
 * The health check starts them (src/app/(frontend)/api/health/route.ts, jobsAutorun): the container's
 * health check calls it from the first seconds, and the server calls it itself once it listens
 * (src/instrumentation.ts, startSiteJobRunner). The instrumentation never loads Payload: Next.js
 * traces its imports apart from the routes', without withPayload's exclusions, and Payload's
 * configuration would bring drizzle-kit, esbuild and TypeScript into the web image
 * (tests/server-trace.check.ts, deploy/smoke.py). The instance is Payload's cached one: every later
 * getPayload of the process gets it, crons included; asking again starts nothing more.
 */
export interface JobRunnerDeps {
  /** One try at starting the crons: resolves when they run. */
  start: () => Promise<unknown>
  log: {
    info: (entry: object, message: string) => void
    error: (entry: object, message: string) => void
  }
  /** Runs `again` later, without holding the process open. */
  later: (again: () => void, ms: number) => void
}

/** Whether this server runs the job queues (the web container only). */
export const jobsAutorun = (env: Record<string, string | undefined> = process.env) =>
  env['JOBS_AUTORUN'] === 'true'

/** The first try comes while the server is not listening yet: soon again, then less often. */
export const FIRST_RETRY_MS = 2_000
export const RETRY_MS = 30_000

/** Starts the crons, and tries again until it can: one failed start must not leave them off. */
export async function startJobRunner(deps: JobRunnerDeps, waitMs = FIRST_RETRY_MS): Promise<void> {
  try {
    await deps.start()
    deps.log.info({ event: 'jobs-autorun' }, 'Tâches planifiées lancées au démarrage')
  } catch (err) {
    // A server that does not listen yet is the usual first answer: said only past the first tries.
    if (waitMs >= RETRY_MS)
      deps.log.error(
        { event: 'jobs-autorun', err },
        'Tâches planifiées non lancées, reprise dans 30 s',
      )
    deps.later(() => void startJobRunner(deps, Math.min(waitMs * 2, RETRY_MS)), waitMs)
  }
}

/**
 * The server's own start (src/instrumentation.ts): its health check, on its own port, starts the
 * crons. Next.js sets PORT once the server listens.
 */
export async function startSiteJobRunner(): Promise<void> {
  const { logger } = await import('@/core/logger')
  await startJobRunner({
    start: async () => {
      const port = process.env['PORT']
      if (!port) throw new Error('Port du serveur pas encore connu')
      const response = await fetch(`http://127.0.0.1:${port}/api/health`, {
        signal: AbortSignal.timeout(10_000),
      })
      if (!response.ok) throw new Error(`Contrôle de santé : ${String(response.status)}`)
    },
    log: logger,
    later: (again, ms) => setTimeout(again, ms).unref(),
  })
}
