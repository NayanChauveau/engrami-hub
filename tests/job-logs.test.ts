import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TaskConfig } from 'payload'
import { instrumentTask, type JobLog } from '../src/core/payload/job-logs'

// One log line per job run (src/core/payload/job-logs.ts): Grafana reads it to chart each queue's
// busy time against its capacity, the wait before a job starts, and to alert on a job with no
// retry left.

const NOW = Date.parse('2026-12-03T10:00:30.000Z')

function run(
  config: TaskConfig,
  job: Record<string, unknown>,
  clock: number[] = [NOW, NOW + 1500],
) {
  const lines: { level: 'info' | 'warn' | 'error'; entry: JobLog }[] = []
  const logger = {
    info: (entry: JobLog) => lines.push({ level: 'info', entry }),
    warn: (entry: JobLog) => lines.push({ level: 'warn', entry }),
    error: (entry: JobLog) => lines.push({ level: 'error', entry }),
  }
  const times = [...clock]
  const wrapped = instrumentTask(config, () => times.shift() ?? NOW)
  const handler = wrapped.handler as (args: unknown) => Promise<unknown>
  const result = handler({
    job: { totalTried: 0, ...job },
    req: { payload: { logger } },
    input: {},
  })
  return { result, lines }
}

/** A task of the test: its slug is not one of the site's generated task types. */
const task = (config: object) => config as unknown as TaskConfig

const ok = task({ slug: 'outbox-send', handler: async () => ({ output: {} }) })
const failing = (retries?: TaskConfig['retries']) =>
  task({
    slug: 'outbox-send',
    retries,
    handler: async () => {
      throw new Error('SMTP indisponible')
    },
  })

void test('a job that succeeds logs its queue, task, duration and wait', async () => {
  const { result, lines } = run(ok, { queue: 'commerce', waitUntil: '2026-12-03T10:00:00.000Z' })
  assert.deepEqual(await result, { output: {} })
  assert.deepEqual(lines, [
    {
      level: 'info',
      entry: {
        event: 'job',
        queue: 'commerce',
        task: 'outbox-send',
        outcome: 'succeeded',
        durationMs: 1500,
        waitMs: 30_000,
        attempt: 1,
      },
    },
  ])
})

void test('without waitUntil the wait counts from the creation, and the default queue is named', async () => {
  const { result, lines } = run(ok, { createdAt: '2026-12-03T09:58:30.000Z' })
  await result
  const [line] = lines
  assert.ok(line)
  assert.equal(line.entry.queue, 'default')
  assert.equal(line.entry.waitMs, 120_000)
})

void test('a job that fails with a retry left is a warning, and the error goes on', async () => {
  const { result, lines } = run(failing(2), { queue: 'commerce', totalTried: 1 })
  await assert.rejects(result, /SMTP indisponible/)
  const [line] = lines
  assert.ok(line)
  assert.equal(line.level, 'warn')
  assert.equal(line.entry.outcome, 'failed')
  assert.equal(line.entry.attempt, 2)
})

void test('a job whose last try fails is an error marked exhausted', async () => {
  for (const [retries, totalTried] of [
    [undefined, 0],
    [0, 0],
    [2, 2],
    [{ attempts: 3 }, 3],
  ] as const) {
    const { result, lines } = run(failing(retries), { queue: 'commerce', totalTried })
    await assert.rejects(result)
    const [line] = lines
    assert.ok(line)
    assert.equal(line.level, 'error', JSON.stringify(retries))
    assert.equal(line.entry.outcome, 'exhausted', JSON.stringify(retries))
    assert.match(String(line.entry.err), /SMTP indisponible/)
  }
})

void test('a task given as a file path is left unchanged', () => {
  const byPath = task({ slug: 'x', handler: 'src/tasks/x.ts#handler' })
  assert.equal(instrumentTask(byPath), byPath)
})
