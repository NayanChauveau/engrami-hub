import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Payload } from 'payload'
import { knownJobs, leaveUnknownJobs } from '../src/core/payload/known-jobs'

const config = (tasks: string[], workflows: string[] = []) =>
  ({
    jobs: {
      tasks: tasks.map((slug) => ({ slug })),
      workflows: workflows.map((slug) => ({ slug })),
    },
  }) as unknown as Payload['config']

void test('a server claims only the jobs of its own tasks and workflows', () => {
  assert.deepEqual(knownJobs(config(['a', 'b'])), { or: [{ taskSlug: { in: ['a', 'b'] } }] })
  assert.deepEqual(knownJobs(config(['a'], ['w'])), {
    or: [{ taskSlug: { in: ['a'] } }, { workflowSlug: { in: ['w'] } }],
  })
  // No task: no job, without an `in` of an empty list.
  assert.deepEqual(knownJobs(config([])), { id: { exists: false } })
})

void test('every run is filtered, with the caller’s own conditions kept, and the tasks read at each run', async () => {
  const calls: unknown[] = []
  const payload = {
    config: config(['a']),
    jobs: { run: (args: unknown) => (calls.push(args), Promise.resolve({})) },
  } as unknown as Payload
  leaveUnknownJobs(payload)
  await payload.jobs.run({ queue: 'q', limit: 1 })
  await payload.jobs.run({ queue: 'q', where: { input: { exists: true } } })
  // Payload's dev-mode reload swaps the config without onInit.
  ;(payload as { config: Payload['config'] }).config = config(['a', 'b'])
  await payload.jobs.run()
  assert.deepEqual(calls, [
    { queue: 'q', limit: 1, where: { or: [{ taskSlug: { in: ['a'] } }] } },
    {
      queue: 'q',
      where: { and: [{ input: { exists: true } }, { or: [{ taskSlug: { in: ['a'] } }] }] },
    },
    { where: { or: [{ taskSlug: { in: ['a', 'b'] } }] } },
  ])
})
