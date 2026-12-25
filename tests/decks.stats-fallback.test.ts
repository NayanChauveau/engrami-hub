import assert from 'node:assert/strict'
import { Writable } from 'node:stream'
import { test } from 'node:test'
import { createLogger } from '../src/core/logger'
import type { DeckStats } from '../src/modules/decks/application/stats'
import { statsOrNull } from '../src/modules/decks/ui/stats-or-null'

// The author page does not depend on its statistics: a failure is logged and the page renders
// without the section.

function capture() {
  const lines: string[] = []
  const stream = new Writable({
    write(chunk: Buffer, _encoding, done) {
      lines.push(chunk.toString())
      done()
    },
  })
  return { lines, log: createLogger(stream) }
}

void test('statsOrNull: the statistics when they load', async () => {
  const { lines, log } = capture()
  const stats = { followers: 2 } as DeckStats
  assert.equal(await statsOrNull(() => Promise.resolve(stats), log), stats)
  assert.deepEqual(lines, [])
})

void test('statsOrNull: a failure is logged as an error and gives null', async () => {
  const { lines, log } = capture()
  const result = await statsOrNull(() => Promise.reject(new Error('db down')), log)
  assert.equal(result, null)
  assert.equal(lines.length, 1)
  const entry = JSON.parse(lines[0] ?? '{}') as {
    level: string
    msg: string
    err: { message: string }
  }
  assert.equal(entry.level, 'error')
  assert.equal(entry.msg, 'deck_stats_failed')
  assert.equal(entry.err.message, 'db down')
})
