// pnpm db:migrate:rebase from end to end, on throwaway repositories: git does the real merges and
// stashes; a stand-in for Payload's migrate:create writes the migration (its clock and its SQL
// chosen by the test), as Payload would against the last snapshot.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { migrationIndex } from '../scripts/migrations-rebase.mjs'
import { repository, type Repository } from './support/git-repository'

const script = resolve('scripts/migrations-rebase.mjs')

const migration = (
  sql: string,
) => `import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql\`
   ${sql}\`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql\`
   SELECT 1;\`)
}
`

/** Payload's `migrate:create <name> --skip-empty`, reduced to what the script relies on. */
const fakePayload = `const { writeFileSync } = require('node:fs')
const args = process.argv.slice(2)
if (args.includes('generate:types')) {
  writeFileSync('src/payload-types.ts', 'export type Generated = true\\n')
  process.exit(0)
}
if (args.includes('generate:importmap')) process.exit(0)
if (process.env.FAKE_FAIL) process.exit(1)
const name = args[args.indexOf('migrate:create') + 1]
const sql = process.env.FAKE_SQL ?? ''
if (!sql) process.exit(0)
const file = 'src/migrations/' + process.env.FAKE_STAMP + '_' + name
writeFileSync(file + '.ts', ${JSON.stringify(migration('@@'))}.replace('@@', sql))
writeFileSync(file + '.json', JSON.stringify({ tables: process.env.FAKE_SNAPSHOT }))
`

/** A site with two migrations on main (« a », then « c » at 12:00) and a branch from before « c ». */
function site(): Repository {
  const repo = repository()
  const files = (names: string[]) => ({
    'src/migrations/index.ts': migrationIndex(names),
    ...Object.fromEntries(
      names.flatMap((name) => [
        [`src/migrations/${name}.ts`, migration(`CREATE TABLE "${name}" ();`)],
        [`src/migrations/${name}.json`, '{}'],
      ]),
    ),
  })
  repo.commit('premier', {
    '.gitignore': 'node_modules/\n',
    'README.md': 'Site\n',
    'src/payload-types.ts': 'export type Base = 1\n',
    ...files(['20261201_100000_a']),
  })
  mkdirSync(join(repo.dir, 'node_modules/payload'), { recursive: true })
  symlinkSync(resolve('node_modules/tsx'), join(repo.dir, 'node_modules/tsx'))
  repo.write({ 'node_modules/payload/bin.js': fakePayload })
  repo.git('branch', 'branche')
  repo.commit('main reçoit c', files(['20261201_100000_a', '20261203_120000_c']))
  repo.git('checkout', '-q', 'branche')
  return repo
}

const rebase = (repo: Repository, env: Record<string, string>, ...args: string[]) =>
  spawnSync(process.execPath, [script, ...args], {
    cwd: repo.dir,
    encoding: 'utf8',
    env: { ...process.env, FAKE_SNAPSHOT: 'a+c+b', ...env },
  })
const names = (repo: Repository) =>
  readdirSync(join(repo.dir, 'src/migrations')).filter((file) => file.endsWith('.ts'))
const own = '20261203_115030_b'
const ownFiles = {
  [`src/migrations/${own}.ts`]: migration(
    `ALTER TABLE "t" ADD COLUMN "b" varchar;\n  UPDATE "t" SET "b" = 'x';`,
  ),
  [`src/migrations/${own}.json`]: '{"tables":"a+b"}',
  'src/migrations/index.ts': migrationIndex(['20261201_100000_a', own]),
}

void test('uncommitted work: fast-forward, work put back, migration regenerated last', () => {
  const repo = site()
  try {
    repo.write({ ...ownFiles, 'README.md': 'Site, en cours\n' })
    const result = rebase(repo, {
      FAKE_STAMP: '20261203_115100',
      FAKE_SQL: 'ALTER TABLE "t" ADD COLUMN "b" varchar;',
    })
    assert.equal(result.status, 0, result.stderr + result.stdout)
    assert.equal(repo.git('rev-parse', 'HEAD'), repo.git('rev-parse', 'main'))
    // Payload stamped it 11:51, before main's 12:00: moved to 12:00:01, the last one.
    assert.deepEqual(names(repo), [
      '20261201_100000_a.ts',
      '20261203_120000_c.ts',
      '20261203_120001_b.ts',
      'index.ts',
    ])
    const index = readFileSync(join(repo.dir, 'src/migrations/index.ts'), 'utf8')
    assert.equal(
      index,
      migrationIndex(['20261201_100000_a', '20261203_120000_c', '20261203_120001_b']),
    )
    assert.equal(readFileSync(join(repo.dir, 'README.md'), 'utf8'), 'Site, en cours\n')
    assert.equal(repo.git('stash', 'list'), '')
    assert.match(result.stdout, /Travail non committé mis de côté/)
    assert.match(result.stdout, /À VÉRIFIER/)
    assert.match(result.stdout, /UPDATE "t" SET "b" = 'x'/)
  } finally {
    repo.cleanup()
  }
})

void test('a committed migration: merged without commit, the index conflict settled', () => {
  const repo = site()
  try {
    repo.commit('b', ownFiles)
    const result = rebase(repo, {
      FAKE_STAMP: '20261203_130000',
      FAKE_SQL: 'ALTER TABLE "t" ADD COLUMN "b" varchar;',
    })
    assert.equal(result.status, 0, result.stderr + result.stdout)
    assert.match(result.stdout, /Fusion de main, sans commit/)
    assert.ok(existsSync(join(repo.dir, '.git/MERGE_HEAD')), 'the merge waits for its commit')
    assert.equal(repo.git('diff', '--name-only', '--diff-filter=U'), '')
    assert.deepEqual(names(repo), [
      '20261201_100000_a.ts',
      '20261203_120000_c.ts',
      '20261203_130000_b.ts',
      'index.ts',
    ])
  } finally {
    repo.cleanup()
  }
})

void test('another conflict stops it, the branch migration put back', () => {
  const repo = site()
  try {
    repo.git('checkout', '-q', 'main')
    repo.commit('main change le README', { 'README.md': 'Site de main\n' })
    repo.git('checkout', '-q', 'branche')
    repo.commit('la branche aussi', { ...ownFiles, 'README.md': 'Site de la branche\n' })
    const result = rebase(repo, { FAKE_STAMP: '20261203_130000', FAKE_SQL: 'SELECT 1;' })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Conflits à résoudre à la main : README\.md/)
    assert.match(result.stderr, /pnpm db:migrate:rebase --sans-fusion/)
    assert.ok(existsSync(join(repo.dir, `src/migrations/${own}.ts`)))
  } finally {
    repo.cleanup()
  }
})

void test('a branch without migration is only brought up to date; nothing left to migrate removes one', () => {
  const repo = site()
  try {
    const result = rebase(repo, {})
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /Aucune migration propre à la branche/)
    assert.match(result.stdout, /À jour\. Rien à régénérer/)
    // A migration main already does: none regenerated.
    repo.write({
      ...ownFiles,
      [`src/migrations/${own}.ts`]: migration('CREATE TABLE "20261203_120000_c" ();'),
    })
    const empty = rebase(repo, { FAKE_STAMP: '20261203_130000', FAKE_SQL: '' }, '--sans-fusion')
    assert.equal(empty.status, 0, empty.stderr)
    assert.match(empty.stdout, /Plus rien à migrer/)
    assert.deepEqual(names(repo), ['20261201_100000_a.ts', '20261203_120000_c.ts', 'index.ts'])
  } finally {
    repo.cleanup()
  }
})

void test('a conflict on the generated types is settled by generating them again', () => {
  const repo = site()
  try {
    repo.git('checkout', '-q', 'main')
    repo.commit('types de main', { 'src/payload-types.ts': 'export type Main = 1\n' })
    repo.git('checkout', '-q', 'branche')
    repo.commit('b et ses types', { ...ownFiles, 'src/payload-types.ts': 'export type B = 1\n' })
    const result = rebase(repo, {
      FAKE_STAMP: '20261203_130000',
      FAKE_SQL: 'ALTER TABLE "t" ADD COLUMN "b" varchar;',
    })
    assert.equal(result.status, 0, result.stderr + result.stdout)
    assert.match(result.stdout, /Types et carte des imports générés à nouveau/)
    assert.equal(
      readFileSync(join(repo.dir, 'src/payload-types.ts'), 'utf8'),
      'export type Generated = true\n',
    )
    assert.equal(repo.git('diff', '--name-only', '--diff-filter=U'), '')
  } finally {
    repo.cleanup()
  }
})

void test('nothing generated while main does not run the branch SQL: a question went unanswered, stopped', () => {
  const repo = site()
  try {
    // Payload asked « created or renamed? » with no terminal, then wrote nothing (13 December 2026).
    repo.write(ownFiles)
    const result = rebase(repo, { FAKE_STAMP: '20261203_130000', FAKE_SQL: '' }, '--sans-fusion')
    assert.equal(result.status, 1, result.stdout)
    assert.match(result.stderr, /n'a rien écrit, mais main ne fait pas encore/)
    assert.match(result.stderr, /ALTER TABLE "t" ADD COLUMN "b" varchar/)
    assert.doesNotMatch(result.stdout, /Plus rien à migrer/)
    assert.ok(existsSync(join(repo.dir, `src/migrations/${own}.ts`)))
    assert.equal(
      readFileSync(join(repo.dir, 'src/migrations/index.ts'), 'utf8'),
      ownFiles['src/migrations/index.ts'],
    )
  } finally {
    repo.cleanup()
  }
})

void test('migrate:create failing puts the branch migration back', () => {
  const repo = site()
  try {
    repo.write(ownFiles)
    const result = rebase(repo, { FAKE_FAIL: '1' }, '--sans-fusion')
    assert.equal(result.status, 1)
    assert.match(result.stderr, /payload migrate:create a échoué : anciennes migrations remises/)
    assert.ok(existsSync(join(repo.dir, `src/migrations/${own}.ts`)))
    assert.equal(
      readFileSync(join(repo.dir, 'src/migrations/index.ts'), 'utf8'),
      ownFiles['src/migrations/index.ts'],
    )
  } finally {
    repo.cleanup()
  }
})

void test('refusals: an unknown base, a merge already in progress', () => {
  const repo = site()
  try {
    const unknown = rebase(repo, {}, '--base', 'nulle-part')
    assert.equal(unknown.status, 1)
    assert.match(unknown.stderr, /Base introuvable : nulle-part/)
    repo.commit('b', ownFiles)
    const env = { FAKE_STAMP: '20261203_130000', FAKE_SQL: 'SELECT 1;' }
    assert.equal(rebase(repo, env).status, 0)
    const again = rebase(repo, env)
    assert.equal(again.status, 1)
    assert.match(again.stderr, /Une fusion ou des conflits sont en cours/)
  } finally {
    repo.cleanup()
  }
})

void test('uncommitted work that conflicts with main: stopped, the stash kept', () => {
  const repo = site()
  try {
    repo.git('checkout', '-q', 'main')
    repo.commit('main change le README', { 'README.md': 'Site de main\n' })
    repo.git('checkout', '-q', 'branche')
    repo.write({ ...ownFiles, 'README.md': 'Site en cours\n' })
    const result = rebase(repo, { FAKE_STAMP: '20261203_130000', FAKE_SQL: 'SELECT 1;' })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /entre en conflit avec main : README\.md/)
    assert.match(repo.git('stash', 'list'), /migrations-rebase-/)
    assert.ok(existsSync(join(repo.dir, `src/migrations/${own}.ts`)))
  } finally {
    repo.cleanup()
  }
})

void test('uncommitted generated types: settled, left unstaged; a migration with no name', () => {
  const repo = site()
  try {
    repo.git('checkout', '-q', 'main')
    repo.commit('types de main', { 'src/payload-types.ts': 'export type Main = 1\n' })
    repo.git('checkout', '-q', 'branche')
    repo.write({
      'src/payload-types.ts': 'export type Branche = 1\n',
      'src/migrations/20261203_115030.ts': ownFiles[`src/migrations/${own}.ts`],
      'src/migrations/20261203_115030.json': '{}',
    })
    const result = rebase(repo, {
      FAKE_STAMP: '20261203_130000',
      FAKE_SQL: 'ALTER TABLE "t" ADD COLUMN "b" varchar;',
    })
    assert.equal(result.status, 0, result.stderr + result.stdout)
    assert.match(result.stdout, /Régénération de la migration « branche »/)
    assert.ok(existsSync(join(repo.dir, 'src/migrations/20261203_130000_branche.ts')))
    assert.equal(repo.git('diff', '--cached', '--name-only'), '')
    assert.equal(
      readFileSync(join(repo.dir, 'src/payload-types.ts'), 'utf8'),
      'export type Generated = true\n',
    )
  } finally {
    repo.cleanup()
  }
})
