import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  allGroups,
  apartFromSite,
  BROWSER_SHARDS,
  changeGroups,
  jobs,
  plan,
  STATIC_SHARDS,
} from '../scripts/moteur.mjs'

const without = (skipped: string[]) => changeGroups.filter((group) => !skipped.includes(group))

void test('Lighthouse never runs on a push nor an ordinary pull request: once a week, on the release one', () => {
  assert.deepEqual(changeGroups, without(['performance']))
  assert.ok(!changeGroups.includes('performance'))
  for (const files of [null, [], ['src/core/ui/button.tsx'], ['tests/performance.ts']])
    assert.ok(!plan(files).groups.includes('performance'), JSON.stringify(files))
  const weekly = readFileSync('.github/workflows/performance.yml', 'utf8')
  // Not every night (Actions minutes count): the release pull request, or by hand.
  assert.doesNotMatch(weekly, /schedule:|cron:|\n {2}push:/)
  assert.match(weekly, /\n {2}pull_request:\n {4}branches: \[main\]\n/)
  assert.match(weekly, /workflow_dispatch:/)
  // A site's release branch (release/AAAA-MM-JJ), and the starter's weekly one (prochaine).
  assert.match(
    weekly,
    /github\.event_name == 'workflow_dispatch' \|\| startsWith\(github\.head_ref, 'release\/'\) \|\|\n\s+github\.head_ref == 'prochaine'/,
  )
  assert.match(weekly, /pnpm test --group=performance/)
})

void test('unknown change (manual run, first push, rewritten history): every change group runs', () => {
  assert.deepEqual(plan(null), { groups: changeGroups, modules: true, site: true })
  assert.deepEqual(plan([]), { groups: changeGroups, modules: true, site: true })
})

void test('what the visitor sees changes: browser tests run', () => {
  for (const file of [
    'src/core/ui/button.tsx',
    'src/app/(frontend)/[locale]/page.tsx',
    'src/migrations/20261120_100000_privacy_purchase.ts',
    'public/favicon.ico',
    'package.json',
    'pnpm-lock.yaml',
    'next.config.mjs',
    'site.config.json',
    'tests/performance.ts',
    'tests/support/analytics-stub.ts',
    'tests/run.mjs',
    'playwright.config.ts',
    'Dockerfile',
    '.nvmrc',
    'tsconfig.json',
    'postcss.config.mjs',
  ])
    assert.deepEqual(plan(['README.md', file]).groups, changeGroups, file)
})

// Tâche T, 9 December 2026: a journey of the browser, or its helpers, only: the database and web
// groups never read them.
void test('browser journeys only: the static group and the browser, nothing else', () => {
  assert.deepEqual(plan(['tests/e2e/orders.spec.ts', 'README.md']), {
    groups: ['static', 'browser'],
    modules: true,
    site: true,
  })
  assert.deepEqual(plan(['tests/e2e/support.ts']).groups, ['static', 'browser'])
  assert.deepEqual(
    plan(['tests/e2e/orders.spec.ts', 'src/core/ui/button.tsx']).groups,
    changeGroups,
  )
})

void test('deployment, CI, scripts or unit tests only: no browser tests', () => {
  for (const files of [
    ['deploy/dispatch.py'],
    ['.github/workflows/deploy.yml', 'scripts/moteur.mjs'],
    ['tests/analytics.test.ts', 'docs/notes.md'],
    ['tests/commerce.integration.ts'],
  ])
    assert.deepEqual(plan(files).groups, without(['browser']), files.join(', '))
})

void test('module removal trials: only when a module, a page, a test or a script changes', () => {
  for (const file of [
    'src/modules/orders/paths.ts',
    'src/app/(frontend)/[locale]/commande/page.tsx',
    'src/site/messages.ts',
    'src/payload.config.ts',
    'tests/orders.domain.test.ts',
    'scripts/remove-module.mjs',
    'package.json',
    'pnpm-lock.yaml',
  ])
    assert.equal(plan([file]).modules, true, file)
  for (const file of ['src/core/ui/button.tsx', 'deploy/dispatch.py', '.github/workflows/ci.yml'])
    assert.equal(plan([file]).modules, false, file)
})

void test('the app a site added changes alone: its checks (static group), no site build nor deploy', () => {
  for (const files of [
    ['mobile/src/app/index.tsx'],
    ['mobile/app.json', 'mobile/package.json', 'mobile/__tests__/sell.test.tsx'],
  ])
    assert.deepEqual(
      plan(files),
      { groups: ['static'], modules: false, site: false },
      files.join(', '),
    )
})

void test('the site may change: it is built, and deployed from main', () => {
  for (const files of [
    ['mobile/src/app/index.tsx', 'src/core/ui/button.tsx'],
    ['packages/shared/src/index.ts'],
    ['mobile/package.json', 'pnpm-lock.yaml'],
    ['pnpm-workspace.yaml'],
    ['.github/workflows/ci.yml'],
    ['deploy/dispatch.py'],
    ['docs/notes.md'],
  ])
    assert.equal(plan(files).site, true, files.join(', '))
})

void test('the groups are those of the test runner', () => {
  const runner = readFileSync('tests/run.mjs', 'utf8')
  assert.ok(
    runner.includes(
      `const allGroups = ${JSON.stringify(allGroups).replaceAll('"', "'").replaceAll(',', ', ')}`,
    ),
  )
})

void test('the browser and static groups run as parallel parts, one CI job each', () => {
  assert.equal(BROWSER_SHARDS, 3)
  // The static group in two (nœud ci-static-sous-10-min: 14.9 min in one job on 10 December 2026).
  assert.equal(STATIC_SHARDS, 2)
  assert.deepEqual(jobs(['static', 'database', 'web', 'browser']), [
    'static 1/2',
    'static 2/2',
    'database',
    'web',
    'browser 1/3',
    'browser 2/3',
    'browser 3/3',
  ])
  assert.deepEqual(jobs(['static']), ['static 1/2', 'static 2/2'])
})

void test('a shared package the site does not depend on is not the site either', () => {
  const root = mkdtempSync(join(tmpdir(), 'moteur-ci-'))
  try {
    const manifest = (dir: string, content: object) => {
      mkdirSync(join(root, dir), { recursive: true })
      writeFileSync(join(root, dir, 'package.json'), JSON.stringify(content))
    }
    manifest('.', { name: 'site', dependencies: { '@site/ui': 'workspace:*' } })
    manifest('packages/shared', { name: '@site/shared' })
    manifest('packages/ui', { name: '@site/ui' })
    const apart = apartFromSite(root)
    assert.equal(plan(['packages/shared/src/rules.ts', 'mobile/app.json'], apart).site, false)
    // The site uses packages/ui: a change there may change the site.
    assert.equal(plan(['packages/ui/src/button.tsx'], apart).site, true)
    assert.equal(plan(['packages/shared/src/rules.ts', 'src/core/site.ts'], apart).site, true)
    // A folder of packages/ without package.json is no workspace: the site, to be safe.
    mkdirSync(join(root, 'packages/notes'))
    assert.equal(plan(['packages/notes/a.md'], apartFromSite(root)).site, true)
    rmSync(join(root, 'packages'), { recursive: true })
    assert.equal(plan(['mobile/app.json'], apartFromSite(root)).site, false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

void test('the CLI prints the plan for $GITHUB_OUTPUT, and nothing to test for a tested tree', () => {
  const cli = (...args: string[]) =>
    spawnSync(process.execPath, ['scripts/moteur.mjs', 'ci', ...args], { encoding: 'utf8' })
  const unknown = cli()
  assert.equal(unknown.status, 0, unknown.stderr)
  assert.match(
    unknown.stdout,
    /^jobs=\["static 1\/2","static 2\/2","database","web","browser 1\/3",/m,
  )
  assert.match(unknown.stdout, /^site=true$/m)
  const head = cli('HEAD')
  assert.equal(head.status, 0, head.stderr)
  assert.match(head.stdout, /^groups=\[/m)
  assert.equal(cli('--tested').stdout, 'groups=[]\njobs=[]\nmodules=false\nsite=true\n')
})

void test('the documentation, the CI’s own files or the skills only: the static group alone, the site still built', () => {
  for (const files of [
    ['docs/notes.md'],
    ['README.md', 'TESTING.md'],
    ['.github/workflows/ci.yml'],
    ['.github/actions/trivy/action.yml', 'docs/audits/outils/2026-12-15.md'],
    ['.claude/skills/tests/SKILL.md'],
    ['mobile/src/app/index.tsx', 'docs/notes.md'],
  ])
    assert.deepEqual(
      plan(files),
      { groups: ['static'], modules: false, site: true },
      files.join(', '),
    )
  // With anything else, the groups that file needs, as before.
  assert.deepEqual(plan(['docs/notes.md', 'tests/analytics.test.ts']).groups, [
    'static',
    'database',
    'web',
  ])
  assert.deepEqual(
    plan(['.github/workflows/ci.yml', 'src/core/ui/button.tsx']).groups,
    changeGroups,
  )
})

void test('tests/run.mjs splits the static group as the CI jobs ask: the node tests in part 2', () => {
  const runner = readFileSync('tests/run.mjs', 'utf8')
  assert.match(
    runner,
    /const staticPart = requested === 'static' && shard \? parseShard\(shard\)\.index : null/,
  )
  const types = runner.indexOf("if (staticShare(1))\n        await stage('static', 'Types générés")
  const unit = runner.indexOf('if (staticShare(2))')
  const rest = runner.indexOf('if (!staticShare(1)) return')
  assert.ok(
    types > 0 && types < unit && unit < rest,
    'types in part 1, node tests in part 2, the rest in part 1',
  )
})
