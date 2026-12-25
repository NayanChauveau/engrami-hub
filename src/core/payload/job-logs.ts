import type { TaskConfig } from 'payload'

/**
 * One JSON log line per job run, read by Grafana (infra-traefik: « File de tâches » panels and alerts):
 * {"level":"info","event":"job","queue":"commerce","task":"outbox-send","outcome":"succeeded",
 *  "durationMs":1500,"waitMs":30000,"attempt":1}
 * - `durationMs` summed over an hour, against the hour, is the queue's busy share: each queue runs one
 *   job at a time, once a minute (autoRun in config.ts), so a queue busy most of the hour falls behind.
 * - `waitMs` is how late the job started: from its `waitUntil` (its schedule or its next retry), or
 *   from its creation.
 * - `outcome`: `succeeded`; `failed` (warning: Payload tries it again); `exhausted` (error: no try left,
 *   the job stays failed until someone looks at it).
 */
export interface JobLog {
  event: 'job'
  queue: string
  task: string
  outcome: 'succeeded' | 'failed' | 'exhausted'
  durationMs: number
  waitMs: number
  attempt: number
  err?: unknown
}

interface JobFields {
  queue?: string | null
  waitUntil?: string | null
  createdAt?: string
  totalTried?: number | null
}

type Level = 'info' | 'warn' | 'error'
type JobLogger = Record<Level, (entry: JobLog, message?: string) => void>

/** The tries a task allows before its job stays failed: Payload does not retry by default. */
function attemptsOf(retries: TaskConfig['retries']) {
  if (typeof retries === 'number') return retries
  return retries?.attempts ?? 0
}

/** The task with its handler logging each run; a handler given as a file path is left as it is. */
export function instrumentTask(task: TaskConfig, now: () => number = Date.now): TaskConfig {
  const handler = task.handler
  if (typeof handler !== 'function') return task
  const instrumented = async (args: Parameters<typeof handler>[0]) => {
    const job = args.job as unknown as JobFields
    const logger = args.req.payload.logger as unknown as JobLogger
    const start = now()
    const since = Date.parse(job.waitUntil || job.createdAt || '')
    const base = {
      event: 'job' as const,
      queue: job.queue || 'default',
      task: task.slug,
      waitMs: Number.isNaN(since) ? 0 : Math.max(0, start - since),
      attempt: (job.totalTried ?? 0) + 1,
    }
    const failure = (err: unknown) => {
      const exhausted = (job.totalTried ?? 0) >= attemptsOf(task.retries)
      const entry: JobLog = {
        ...base,
        outcome: exhausted ? 'exhausted' : 'failed',
        durationMs: now() - start,
        ...(err === undefined ? {} : { err }),
      }
      logger[exhausted ? 'error' : 'warn'](
        entry,
        exhausted ? 'Tâche en échec définitif' : 'Tâche en échec',
      )
    }
    try {
      const result = await handler(args)
      logger.info({ ...base, outcome: 'succeeded', durationMs: now() - start })
      return result
    } catch (error) {
      failure(error)
      throw error
    }
  }
  return { ...task, handler: instrumented }
}
