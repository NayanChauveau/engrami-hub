import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { readiness, releaseCommit } from '../src/core/http/readiness'

const flag = join(mkdtempSync(join(tmpdir(), 'ready-')), 'draining')

void test('ready answers 200 while the container takes traffic', async () => {
  const response = readiness(flag, null)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { status: 'ready' })
})

void test('ready gives the commit the deploy ran, for what is delivered after the site', async () => {
  const commit = 'a'.repeat(40)
  assert.deepEqual(await readiness(flag, commit).json(), { status: 'ready', commit })
  assert.equal(releaseCommit(commit), commit)
  // Anything else is no commit: never an arbitrary value echoed by a public route.
  for (const value of [undefined, '', 'main', 'A'.repeat(40), `${commit}\n`]) {
    assert.equal(releaseCommit(value), null, String(value))
  }
})

void test('ready answers 503 once the deploy marks the container as draining', async () => {
  writeFileSync(flag, '')
  try {
    const response = readiness(flag, 'a'.repeat(40))
    assert.equal(response.status, 503)
    assert.deepEqual(await response.json(), { status: 'draining' })
  } finally {
    rmSync(flag, { force: true })
  }
})
