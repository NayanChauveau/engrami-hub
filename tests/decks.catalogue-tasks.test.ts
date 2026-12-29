import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decksModule } from '../src/modules/decks/module'

/** The text of a drizzle `sql` query (its string chunks). */
const textOf = (query: unknown): string =>
  ((query as { queryChunks?: unknown[] }).queryChunks ?? [])
    .map((chunk) =>
      typeof chunk === 'object' && chunk !== null && 'value' in chunk
        ? String(chunk.value)
        : typeof chunk === 'object' && chunk !== null && 'queryChunks' in chunk
          ? textOf(chunk)
          : '',
    )
    .join('')

const taskOf = (slug: string) => {
  const task = decksModule.tasks?.find((t) => t.slug === slug)
  assert.ok(task, slug)
  assert.equal(typeof task.handler, 'function')
  return task
}

const run = (slug: string, execute: (query: unknown) => Promise<unknown>) => {
  const handler = taskOf(slug).handler as (args: unknown) => Promise<{ output: unknown }>
  const drizzle = {
    execute,
    transaction: (work: (tx: { execute: typeof execute }) => Promise<unknown>) => work({ execute }),
  }
  return handler({ req: { payload: { db: { drizzle } } } })
}

void test('the hourly refresh: slug, cron, queue, retries, and it refreshes the counters', async () => {
  const task = taskOf('decks-catalogue-refresh')
  assert.deepEqual(task.schedule, [{ cron: '15 * * * *', queue: 'decks' }])
  assert.equal(task.retries, 2)
  assert.ok(decksModule.queues?.includes('decks'))
  const queries: string[] = []
  const result = await run('decks-catalogue-refresh', (query) => {
    queries.push(textOf(query))
    return Promise.resolve({ rows: [] })
  })
  assert.deepEqual(result, { output: {} })
  assert.ok(
    queries.some((q) => q.includes('FROM ratings')),
    queries.join('\n'),
  )
})

void test('the rebuild: queue only (no schedule), and it rewrites the whole index', async () => {
  const task = taskOf('decks-catalogue-rebuild')
  assert.equal(task.schedule, undefined)
  const queries: string[] = []
  const result = await run('decks-catalogue-rebuild', (query) => {
    queries.push(textOf(query))
    return Promise.resolve({ rows: [] })
  })
  assert.deepEqual(result, { output: {} })
  assert.ok(
    queries.some((q) => q.includes('DELETE FROM tag_counts')),
    queries.join('\n'),
  )
})

void test('both tasks let a failure through, so that the job is retried', async () => {
  for (const slug of ['decks-catalogue-refresh', 'decks-catalogue-rebuild'])
    await assert.rejects(
      run(slug, () => Promise.reject(new Error('database down'))),
      /database down/,
      slug,
    )
})

void test('the note index backfill: queued by its migration, and every hour', () => {
  // The migration's job alone was not enough: during the deploy of 29 December 2026 the previous
  // web container, which did not know the task, took it first and failed it for good. The hourly
  // schedule fills what is left (an edition with rows is skipped).
  const task = taskOf('decks-note-search-backfill')
  assert.deepEqual(task.schedule, [{ cron: '5 * * * *', queue: 'decks' }])
  assert.equal(task.retries, 3)
})
