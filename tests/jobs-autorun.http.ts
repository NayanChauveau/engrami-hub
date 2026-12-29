import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { getPayload, type TaskType } from 'payload'
import config from '../src/payload.config'

// With JOBS_AUTORUN=true, the jobs run from the server's start: a server that only ever served public
// pages and its health check still runs a queued job within the minute. Payload starts its crons
// only for a getPayload({ cron: true }), which its REST API and administration pages ask for and the
// site's own pages do not: without the start (src/instrumentation.ts, through the health check),
// nothing ran until someone opened /admin.

if (!new URL(process.env['DATABASE_URL'] || '').pathname.endsWith('_test'))
  throw new Error('Une base isolée finissant par _test est requise.')
const origin = process.env['TEST_ORIGIN'] || 'http://localhost:3201'
const serverLog = process.env['SERVER_LOG'] || ''
assert.ok(serverLog, 'SERVER_LOG est requis : le journal du serveur lancé pour ce test.')

/** A cron tick comes within 60 s; the margin is for the job's own run. */
const WITHIN_MS = 70_000

const payload = await getPayload({ config })
try {
  // Like a visitor: a public page and the health check, never /admin nor Payload's REST API.
  for (const path of ['/', '/fr', '/api/health']) {
    const response = await fetch(`${origin}${path}`, { redirect: 'manual' })
    assert.ok(response.status < 500, `${path} : ${String(response.status)}`)
  }
  const tasks = payload.config.jobs.tasks ?? []
  const task = tasks.find((candidate) => candidate.schedule?.length)
  if (!task) {
    console.log('Aucune tâche planifiée sur ce site : rien à vérifier.')
  } else {
    const queue = task.schedule?.[0]?.queue ?? 'default'
    // Queued by code, due now: what a migration or a module does, and what the server must pick up.
    // Typed loosely: a site whose modules schedule no task has no payload-jobs collection in its
    // generated types (init-site without any module, série 58), though this branch never runs there.
    const job = (await payload.jobs.queue({
      task: task.slug as TaskType,
      queue,
      input: {},
    })) as { id: number | string }
    // Payload's queue, read from the configuration: only a site that schedules a task has it in
    // its generated types.
    // Compared as a plain string: in a site without it, 'payload-jobs' is no slug of its types.
    const queues = new Set<string>(['payload-jobs'])
    const jobsCollection = payload.config.collections.find(({ slug }) => queues.has(slug))?.slug
    assert.ok(jobsCollection, 'Une tâche est planifiée, mais Payload n’a pas sa file payload-jobs.')
    const start = Date.now()
    let left = false
    while (Date.now() - start < WITHIN_MS) {
      const found = await payload.find({
        collection: jobsCollection,
        where: { id: { equals: job.id } },
        depth: 0,
      })
      const row = found.docs[0] as { completedAt?: string | null } | undefined
      if (!row || row.completedAt) {
        left = true
        break
      }
      await new Promise((done) => setTimeout(done, 1000))
    }
    const lines = readFileSync(serverLog, 'utf8').split('\n')
    const ran = lines.some(
      (line) => line.includes('"event":"job"') && line.includes(`"task":"${task.slug}"`),
    )
    assert.ok(
      left && ran,
      `La tâche ${task.slug} (file ${queue}), mise en file, n'est pas partie en ` +
        `${String(WITHIN_MS / 1000)} s : avec JOBS_AUTORUN=true, le serveur ne lance pas ses crons ` +
        'au démarrage (src/instrumentation.ts), et rien ne tourne avant une visite de /admin.',
    )
    // Started by the server itself, once it listened (src/instrumentation.ts, startSiteJobRunner),
    // not only by the health checks of this test and of its launcher.
    assert.ok(
      lines.some(
        (line) => line.includes('"event":"jobs-autorun"') && line.includes('lancées au démarrage'),
      ),
      'Le serveur n’a pas lancé lui-même ses tâches à son démarrage (src/instrumentation.ts).',
    )
    console.log(
      `Tâche ${task.slug} partie en ${String(Math.round((Date.now() - start) / 1000))} s.`,
    )
  }
} finally {
  await payload.destroy()
}
