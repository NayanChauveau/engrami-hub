import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { recallAdmin, rememberAdmin } from './support/browser-admin'

const dir = mkdtempSync(join(tmpdir(), 'browser-admin-'))
after(() => {
  rmSync(dir, { recursive: true, force: true })
})

void test('browser admin: a restarted worker signs in with what the first one enrolled', () => {
  const file = join(dir, 'run', 'browser-admin.json')
  // A new run: nothing enrolled yet, so the worker registers the first account.
  assert.equal(recallAdmin(file), null)
  rememberAdmin(file, {
    email: 'browser-admin@example.test',
    password: 'p'.repeat(48),
    secret: 'S'.repeat(32),
  })
  assert.deepEqual(recallAdmin(file), { password: 'p'.repeat(48), secret: 'S'.repeat(32) })
  assert.equal(statSync(file).mode & 0o077, 0)
})

void test('browser admin: a half-written or unenrolled file is no administrator', () => {
  for (const [name, content] of [
    ['half.json', '{"password": "pp'],
    ['unenrolled.json', JSON.stringify({ password: 'p', secret: '' })],
    ['other.json', JSON.stringify({ password: 1, secret: 'S' })],
  ] as const) {
    writeFileSync(join(dir, name), content)
    assert.equal(recallAdmin(join(dir, name)), null, name)
  }
})
