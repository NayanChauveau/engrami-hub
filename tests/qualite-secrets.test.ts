// gitleaks: no secret in the code nor in git's history (scripts/qualite/secrets.mjs).
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { entriesWithoutReason, findings, gitleaksArgs } from '../scripts/qualite/secrets.mjs'
import { absent, versionOf } from '../scripts/qualite/outils.mjs'

const script = join(import.meta.dirname, '../scripts/qualite/secrets.mjs')

void test('gitleaks: redacted, all of history or only since a branch', () => {
  const all = gitleaksArgs({ report: 'r.json' })
  assert.ok(all.includes('--redact'))
  assert.ok(!all.includes('--log-opts'))
  const since = gitleaksArgs({ since: 'main', report: 'r.json' })
  assert.equal(since[since.indexOf('--log-opts') + 1], 'main..HEAD')
})

void test('a finding says where, never the secret', () => {
  const [one] = findings([
    {
      RuleID: 'stripe-access-token',
      File: 'a.ts',
      StartLine: 3,
      Commit: 'abcdef123456',
      Fingerprint: 'abcdef123456:a.ts:stripe-access-token:3',
    },
  ])
  assert.deepEqual(one, {
    regle: 'stripe-access-token',
    fichier: 'a.ts',
    ligne: 3,
    commit: 'abcdef1',
    empreinte: 'abcdef123456:a.ts:stripe-access-token:3',
  })
})

void test('each accepted fingerprint has its reason above it', () => {
  assert.deepEqual(
    entriesWithoutReason('# pourquoi\nabc:a.ts:r:1\nabc:a.ts:r:2\n\nabc:b.ts:r:1\n#\nabc:c.ts:r:1'),
    ['abc:b.ts:r:1', 'abc:c.ts:r:1'],
  )
})

void test('proof: a fake key committed on a branch is refused, a marked test value is not', (t) => {
  if (!versionOf('gitleaks')) {
    t.skip('gitleaks absent (brew install gitleaks)')
    return
  }
  const repo = mkdtempSync(join(tmpdir(), 'gitleaks-preuve-'))
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      stdio: 'ignore',
    })
  git('init', '-q', '-b', 'main')
  writeFileSync(join(repo, 'a.ts'), 'export const a = 1\n')
  git('add', '.')
  git('commit', '-qm', 'base')
  git('checkout', '-qb', 'branche')
  // Built at run time: the fake key is never written whole in this repository.
  const key = ['sk', 'live', '51H8sKfLxQ2pVn7RzT4wY6mB9cD3eF5gH7jK1lM'].join('_')
  writeFileSync(join(repo, 'b.ts'), `export const test = '${key}' // gitleaks:allow\n`)
  git('add', '.')
  git('commit', '-qm', 'valeur de test marquée')
  const marked = spawnSync('node', [script, '--depuis', 'main'], { cwd: repo, encoding: 'utf8' })
  assert.equal(marked.status, 0, marked.stderr)
  writeFileSync(join(repo, 'c.ts'), `export const stripe = '${key}'\n`)
  git('add', '.')
  git('commit', '-qm', 'secret')
  const refused = spawnSync('node', [script, '--depuis', 'main'], { cwd: repo, encoding: 'utf8' })
  assert.equal(refused.status, 1)
  assert.match(refused.stderr, /c\.ts:1 stripe-access-token/)
  assert.ok(!refused.stderr.includes(key), 'the secret is never printed')
})

void test('a missing program: skipped with a warning in the pre-lot, 2 in the audits', (t) => {
  const warn = t.mock.method(console, 'warn', () => undefined)
  const error = t.mock.method(console, 'error', () => undefined)
  assert.equal(absent('gitleaks', 'secrets', ['--depuis', 'main']), 0)
  assert.match(
    String(warn.mock.calls[0]?.arguments[0]),
    /gitleaks absent .*brew install gitleaks.*Contrôle sauté/,
  )
  assert.equal(absent('gitleaks', 'secrets', []), 2)
  assert.match(String(error.mock.calls[0]?.arguments[0]), /brew install gitleaks/)
})
