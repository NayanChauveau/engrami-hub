import type { Payload, Where } from 'payload'

/**
 * Jobs of a task this server does not know are left in the queue, never failed.
 *
 * During a deploy, the new version's migration may queue a task the old web container, still
 * running its queues (JOBS_AUTORUN), does not have; a request served by the new container during
 * the swap may too, and so may the version a rollback leaves. Payload fails such a job for good
 * (runJobs: « Task '…' is not registered in payload.config.jobs. »), with no retry: the task never
 * runs. Each server therefore only claims the jobs of its own tasks (`leaveUnknownJobs`), and the
 * version that knows the task takes the job when it starts.
 */
export const UNREGISTERED = 'is not registered in payload.config.jobs.'

/** The jobs this server can run: those of its tasks and workflows. */
export function knownJobs(config: Payload['config']): Where {
  const tasks = (config.jobs.tasks ?? []).map((task) => String(task.slug))
  const workflows = (config.jobs.workflows ?? []).map(({ slug }) => slug)
  const known: Where[] = [
    ...(tasks.length ? [{ taskSlug: { in: tasks } }] : []),
    ...(workflows.length ? [{ workflowSlug: { in: workflows } }] : []),
  ]
  // No task at all: no job (an `in` of an empty list is not valid SQL; every job has an id).
  return known.length ? { or: known } : { id: { exists: false } }
}

/**
 * Every run of this Payload claims only the jobs it knows: the queues' crons (jobs.autoRun) as
 * well as a script's `payload.jobs.run`. A run by id (`runByID`) is left as it is. The tasks are
 * read at each run: Payload's dev-mode reload swaps the config without calling onInit again.
 */
export function leaveUnknownJobs(payload: Payload): void {
  const run = payload.jobs.run
  payload.jobs.run = (args) => {
    const known = knownJobs(payload.config)
    return run({ ...args, where: args?.where ? { and: [args.where, known] } : known })
  }
}

/**
 * The jobs an earlier version failed because it did not know their task, now known: queued again,
 * once, by the web container at its start. Payload failed them before their task ran, so running
 * them now is their first run. Returns their ids.
 */
export async function reviveUnregisteredJobs(payload: Payload): Promise<number[]> {
  const failed = await payload.find({
    collection: 'payload-jobs',
    where: { and: [{ hasError: { equals: true } }, knownJobs(payload.config)] },
    pagination: false,
    depth: 0,
    select: { error: true },
  })
  const ids = failed.docs
    .filter((job) => {
      const message = (job.error as { message?: unknown } | null | undefined)?.message
      return typeof message === 'string' && message.endsWith(UNREGISTERED)
    })
    .map((job) => job.id)
  if (ids.length)
    await payload.update({
      collection: 'payload-jobs',
      where: { id: { in: ids } },
      data: { hasError: false, error: null, processing: false, totalTried: 0 },
      depth: 0,
    })
  return ids
}
