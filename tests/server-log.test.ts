// The test server's own log (tests/support/server-log.mjs): what the server writes goes to the suite's
// log, as before, and to a file of its own, that a test reads instead of the suite's whole log.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { closeSync, mkdtempSync, openSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { teeOutput } from './support/server-log.mjs'

void test('a server’s output reaches the suite’s log and its own file, nothing else in the latter', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'server-log-'))
  const suite = join(dir, 'suite.log')
  const own = join(dir, 'server.log')
  const suiteFd = openSync(suite, 'a')
  try {
    // What the rest of the suite writes (a runner's duration, say): never in the server's own file.
    // tests/accounts-admin.http.ts looked for six digits in the whole suite's log (27 December 2026).
    const other = spawn(process.execPath, ['-e', 'console.log("✔ test (123456.7ms)")'], {
      stdio: ['ignore', suiteFd, suiteFd],
    })
    await new Promise((done) => other.once('close', done))
    const server = spawn(
      process.execPath,
      ['-e', 'console.log("ready"); console.error("a warning")'],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    )
    teeOutput(server, suiteFd, own)
    await new Promise((done) => server.once('close', done))
  } finally {
    closeSync(suiteFd)
  }
  const ownText = readFileSync(own, 'utf8')
  assert.match(ownText, /ready/)
  assert.match(ownText, /a warning/)
  assert.doesNotMatch(ownText, /123456/)
  const suiteText = readFileSync(suite, 'utf8')
  assert.match(suiteText, /123456/)
  assert.match(suiteText, /ready/)
  assert.match(suiteText, /a warning/)
})
