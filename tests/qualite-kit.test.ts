// A site's ratchets judge the site's code, never the kit's files (scripts/qualite/kit.mjs).
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { inKit } from '../scripts/qualite/copies.mjs'
import { kitOwned } from '../scripts/qualite/kit.mjs'

const manifest = {
  pieces: {
    core: { files: ['src/**', 'scripts/**'] },
    orders: { requires: ['core'], files: ['src/modules/orders/**'] },
  },
  perSite: ['src/site/**'],
}

void test('the kit’s files: its own paths, in the site’s pieces, never per site nor ignored', () => {
  const owned = kitOwned(
    manifest,
    ['src/core/a.ts', 'src/site/b.ts', 'src/modules/orders/c.ts', 'scripts/d.mjs'],
    { pieces: ['core'], ignore: ['scripts/d.mjs'] },
  )
  assert.deepEqual([...owned], ['src/core/a.ts'])
})

void test('a clone is the kit’s only when both its sides are kit files', () => {
  const kit = new Set(['scripts/a.mjs', 'scripts/b.mjs'])
  assert.equal(inKit({ a: 'scripts/a.mjs:3', b: 'scripts/b.mjs:9' }, kit), true)
  assert.equal(inKit({ a: 'scripts/a.mjs:3', b: 'src/site/c.ts:1' }, kit), false)
})

/** A git folder with these files, committed on `branch`. */
function repository(files: Record<string, string>, branch = 'main') {
  const dir = mkdtempSync(join(tmpdir(), 'qualite-kit-'))
  execFileSync('git', ['init', '-q', '-b', branch], { cwd: dir })
  write(dir, files)
  commit(dir, 'départ')
  return dir
}
function write(dir: string, files: Record<string, string>) {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(dir, dirname(path)), { recursive: true })
    writeFileSync(join(dir, path), content)
  }
}
function commit(dir: string, message: string) {
  const git = ['-c', 'user.name=t', '-c', 'user.email=t@t']
  execFileSync('git', [...git, 'add', '.'], { cwd: dir })
  execFileSync('git', [...git, 'commit', '-qm', message], { cwd: dir })
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim()
}
/** A function with `n` branches: complexity n + 1. */
const branchy = (name: string, n: number) =>
  `export function ${name}(x: number) {\n${Array.from({ length: n }, (_, i) => `  if (x === ${i}) return ${i}\n`).join('')}  return -1\n}\n`

void test('proof: after an update, the kit’s complex file is left to the kit, the site’s is judged', () => {
  const kit = repository({
    'starter.json': JSON.stringify({ ...manifest, perSite: ['src/site/**', '.starter.json'] }),
    'scripts/tool.mjs': branchy('tool', 3),
  })
  const v1 = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: kit, encoding: 'utf8' }).trim()
  write(kit, { 'scripts/tool.mjs': branchy('tool', 20) })
  const v2 = commit(kit, 'un outil plus complexe')
  const record = (version: string) =>
    `${JSON.stringify({ repository: kit, version, pieces: ['core'] })}\n`
  const site = repository({
    '.starter.json': record(v1),
    'scripts/tool.mjs': branchy('tool', 3),
    'src/site/page.ts': branchy('page', 3),
  })
  execFileSync('git', ['checkout', '-qb', 'mise-a-jour'], { cwd: site })
  write(site, {
    '.starter.json': record(v2),
    'scripts/tool.mjs': branchy('tool', 20),
    'src/site/page.ts': branchy('page', 20),
  })
  commit(site, 'mise à jour du kit, et une page plus complexe')
  const script = join(import.meta.dirname, '../scripts/qualite/complexite.mjs')
  const check = spawnSync('node', [script, '--racine', site, '--depuis', 'main', '--kit', kit], {
    encoding: 'utf8',
  })
  assert.equal(check.status, 1, check.stdout + check.stderr)
  assert.match(check.stderr, /src\/site\/page\.ts/)
  assert.doesNotMatch(check.stderr, /scripts\/tool\.mjs/)
  assert.match(check.stdout, /1 fichier\(s\) du kit laissé\(s\) à son propre cliquet/)
})
