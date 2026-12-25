// jscpd: the code copied and pasted, a ratchet against main (scripts/qualite/copies.mjs).
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { clones, jscpdArgs } from '../scripts/qualite/copies.mjs'

const script = join(import.meta.dirname, '../scripts/qualite/copies.mjs')

void test('jscpd: the roots, the ignored files, against a branch when asked', () => {
  const all = jscpdArgs({ roots: ['src'], output: '/o' })
  assert.ok(all.join(' ').includes('**/*.test.ts'))
  assert.ok(!all.includes('--baseline-from-ref'))
  const since = jscpdArgs({ roots: ['src'], output: '/o', since: 'main' })
  assert.equal(since[since.indexOf('--baseline-from-ref') + 1], 'main')
  assert.equal(since.at(-1), 'src')
})

void test('the clones, the biggest first, paths from the root', () => {
  const found = clones(
    {
      duplicates: [
        {
          lines: 6,
          firstFile: { name: '/r/src/a.ts', start: 1 },
          secondFile: { name: '/r/src/b.ts', start: 3 },
        },
        {
          lines: 40,
          isNew: true,
          firstFile: { name: '/r/src/c.ts', start: 2 },
          secondFile: { name: '/r/src/d.ts', start: 9 },
        },
      ],
    },
    '/r',
  )
  assert.deepEqual(found, [
    { lignes: 40, nouveau: true, a: 'src/c.ts:2', b: 'src/d.ts:9' },
    { lignes: 6, nouveau: false, a: 'src/a.ts:1', b: 'src/b.ts:3' },
  ])
})

void test('proof: yesterday’s copy passes, a new one on the branch fails', () => {
  const site = mkdtempSync(join(tmpdir(), 'jscpd-preuve-'))
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', site, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      stdio: 'ignore',
    })
  const body = (name: string) =>
    `export function ${name}(items: { price: number; quantity: number; discount?: number }[]) {\n` +
    Array.from(
      { length: 12 },
      (_, i) =>
        `  const step${i} = items.map((item) => item.price * item.quantity - (item.discount ?? 0) + ${i})\n`,
    ).join('') +
    `  return [${Array.from({ length: 12 }, (_, i) => `step${i}`).join(', ')}]\n}\n`
  mkdirSync(join(site, 'src'), { recursive: true })
  git('init', '-q', '-b', 'main')
  writeFileSync(join(site, 'src/a.ts'), body('a'))
  writeFileSync(join(site, 'src/b.ts'), body('b'))
  git('add', '.')
  git('commit', '-qm', 'une vieille copie')
  git('checkout', '-qb', 'branche')
  const check = () =>
    spawnSync('node', [script, '--racine', site, '--depuis', 'main'], { encoding: 'utf8' })
  const old = check()
  assert.equal(old.status, 0, old.stderr)
  writeFileSync(join(site, 'src/c.ts'), body('c'))
  git('add', '.')
  git('commit', '-qm', 'une nouvelle copie')
  const refused = check()
  assert.equal(refused.status, 1, refused.stdout)
  assert.match(refused.stderr, /src\/c\.ts/)
})
