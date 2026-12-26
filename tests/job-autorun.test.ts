import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { FIRST_RETRY_MS, jobsAutorun, startJobRunner } from '../src/core/payload/job-autorun'

void test('the job runner starts once, and tries again soon, then every 30 s, until it can', async () => {
  const later: { again: () => void; ms: number }[] = []
  const errors: string[] = []
  let tries = 0
  const deps = {
    start: () => (++tries < 7 ? Promise.reject(new Error('pas encore')) : Promise.resolve()),
    log: { info: () => undefined, error: (_: object, message: string) => errors.push(message) },
    later: (again: () => void, ms: number) => later.push({ again, ms }),
  }
  await startJobRunner(deps)
  while (later.length) {
    later.shift()?.again()
    await new Promise((done) => setImmediate(done))
  }
  assert.equal(tries, 7)
  // 2, 4, 8, 16 s while the server comes up, quiet; then every 30 s, said.
  assert.equal(FIRST_RETRY_MS, 2_000)
  assert.equal(errors.length, 2)
  assert.match(errors[0] ?? '', /reprise dans 30 s/)
})

void test('the server starts the crons through its health check, never by loading Payload itself', () => {
  assert.equal(jobsAutorun({ JOBS_AUTORUN: 'true' }), true)
  assert.equal(jobsAutorun({}), false)
  const instrumentation = readFileSync('src/instrumentation.ts', 'utf8')
  assert.match(instrumentation, /JOBS_AUTORUN'\] === 'true'[\s\S]*startSiteJobRunner/)
  const runner = readFileSync('src/core/payload/job-autorun.ts', 'utf8')
  // Next.js traces the instrumentation's imports without withPayload's exclusions.
  assert.doesNotMatch(runner, /from 'payload'|import\('payload'\)|@payload-config/)
  assert.match(runner, /\/api\/health/)
  const health = readFileSync('src/app/(frontend)/api/health/route.ts', 'utf8')
  assert.match(health, /getPayload\(\{ config, cron: jobsAutorun\(\) \}\)/)
})
