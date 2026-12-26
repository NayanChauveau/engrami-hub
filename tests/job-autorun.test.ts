import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { RETRY_MS, startJobRunner } from '../src/core/payload/job-autorun'

const silent = { info: () => undefined, error: () => undefined }

void test('the job runner starts once, and tries again while the database is not there', async () => {
  const later: { again: () => void; ms: number }[] = []
  let tries = 0
  const deps = {
    start: () => (++tries < 3 ? Promise.reject(new Error('base absente')) : Promise.resolve()),
    log: silent,
    later: (again: () => void, ms: number) => later.push({ again, ms }),
  }
  await startJobRunner(deps)
  assert.equal(tries, 1)
  assert.deepEqual(
    later.map(({ ms }) => ms),
    [RETRY_MS],
  )
  later.shift()?.again()
  await new Promise((done) => setImmediate(done))
  assert.equal(tries, 2)
  later.shift()?.again()
  await new Promise((done) => setImmediate(done))
  assert.equal(tries, 3)
  assert.equal(later.length, 0, 'started: no more tries')
})

void test('the server starts the crons when JOBS_AUTORUN=true, with Payload’s cron option', () => {
  const instrumentation = readFileSync('src/instrumentation.ts', 'utf8')
  assert.match(instrumentation, /JOBS_AUTORUN'\] === 'true'[\s\S]*startSiteJobRunner/)
  const runner = readFileSync('src/core/payload/job-autorun.ts', 'utf8')
  assert.match(runner, /getPayload\(\{ config, cron: true \}\)/)
})
