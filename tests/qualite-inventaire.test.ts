// The tool counter (scripts/qualite/inventaire.mjs), run by pnpm audits.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  brokenCitations,
  commandPattern,
  inventory,
  inventoryMeasure,
  lastReds,
  suiteStages,
  workflowJobs,
} from '../scripts/qualite/inventaire.mjs'

void test('a command is cited in a shell line or a JS array, never by a longer name', () => {
  const lint = commandPattern('lint', '.')
  assert.ok(lint.test('pnpm lint'))
  assert.ok(lint.test("run('pnpm', ['lint'])"))
  assert.ok(lint.test("command: ['pnpm', 'run', 'lint']"))
  assert.ok(!lint.test('pnpm lint:fix'))
  assert.ok(!lint.test('pnpm lint-staged'))
  const mobile = commandPattern('check', 'mobile')
  assert.ok(mobile.test('pnpm --dir mobile check'))
  assert.ok(mobile.test("['pnpm', '--dir', 'mobile', 'check']"))
  assert.ok(!mobile.test('pnpm check'))
})

void test('every command, script and step, with who calls it', () => {
  const tools = inventory({
    packages: [
      {
        dir: '.',
        scripts: {
          test: 'node tests/run.mjs',
          audits: 'node scripts/qualite/audits.mjs',
          'lint:fix': 'pnpm lint --fix',
          lint: 'eslint .',
          oublie: 'node scripts/oublie.mjs',
        },
      },
      { dir: 'mobile', scripts: { check: 'node scripts/check.mjs' } },
    ],
    files: [
      { path: 'scripts/qualite/audits.mjs', text: "import { x } from './outils.mjs'" },
      { path: 'scripts/qualite/outils.mjs', text: 'export const x = 1' },
      { path: 'scripts/oublie.mjs', text: '' },
      { path: 'scripts/qualite/outils.test.mjs', text: '' },
      { path: 'mobile/scripts/check.mjs', text: '' },
      {
        path: 'tests/run.mjs',
        text: "await stage('static', 'Types', () => run('pnpm', ['lint']))\nawait stage(['web', 'performance'], `Build ${x}`, f)",
      },
      {
        path: '.github/workflows/ci.yml',
        text: 'jobs:\n  static:\n    steps:\n      - run: pnpm test\n  web:\n    runs-on: x\n',
      },
      { path: '.claude/skills/x/SKILL.md', text: 'Lancer `pnpm --dir mobile check`.' },
    ],
    prelot: ['type-check du site'],
  })
  const of = (nom: string) => tools.find((tool) => tool.nom === nom)?.appels
  assert.deepEqual(of('pnpm test'), ['CI'])
  assert.deepEqual(of('pnpm lint'), ['pnpm lint:fix', 'test'])
  assert.deepEqual(of('pnpm lint:fix'), [])
  assert.deepEqual(of('pnpm --dir mobile check'), ['skill'])
  // Imported by an entry point: called by it.
  assert.deepEqual(of('scripts/qualite/outils.mjs'), ['audits'])
  assert.deepEqual(of('scripts/qualite/audits.mjs'), ['pnpm audits'])
  assert.deepEqual(of('scripts/oublie.mjs'), ['pnpm oublie'])
  assert.deepEqual(of('mobile/scripts/check.mjs'), ['pnpm --dir mobile check'])
  // A test file is no tool; the steps come from the pre-lot, the suite and the CI.
  assert.equal(of('scripts/qualite/outils.test.mjs'), undefined)
  assert.deepEqual(
    tools.filter((tool) => tool.type === 'étape').map((tool) => tool.nom),
    [
      'prelot : type-check du site',
      'test : Types',
      'test : Build ${x}',
      'CI : ci.yml static',
      'CI : ci.yml web',
    ],
  )
})

void test('the suite’s stages and the workflow’s jobs, read without running anything', () => {
  assert.deepEqual(
    suiteStages("async function stage(group, name) {}\nawait stage('static', 'A l\\'unité', f)"),
    ["A l\\'unité"],
  )
  assert.deepEqual(
    workflowJobs(
      'on: push\njobs:\n  one:\n    steps:\n      - x: 1\n  two: # deux\n    a: b\nenv:\n  three: 1\n',
    ),
    ['one', 'two'],
  )
  assert.deepEqual(workflowJobs('on: push\n'), [])
})

void test('a skill citing a command that does not exist fails; pnpm’s own commands and other folders do not', () => {
  const files = [
    {
      path: 'AGENTS.md',
      text: 'Lancer `pnpm verrous:qui`, puis `pnpm install` et `pnpm machine:qui`.',
    },
    {
      path: '.claude/skills/a/SKILL.md',
      text: '```bash\npnpm --dir mobile ios:dev\npnpm --dir ailleurs x\n```',
    },
    { path: 'README.md', text: '`pnpm absent`' },
  ]
  assert.deepEqual(
    brokenCitations(files, { 'machine:qui': 'x' }, [{ dir: 'mobile', scripts: {} }]),
    [
      { fichier: 'AGENTS.md', citation: 'pnpm verrous:qui' },
      { fichier: '.claude/skills/a/SKILL.md', citation: 'pnpm --dir mobile ios:dev' },
    ],
  )
})

void test('the measure: counts, the idle tools, what moved since the previous report or the site’s base', () => {
  const tools = [
    { type: 'commande' as const, nom: 'pnpm a', fichier: 'package.json', appels: ['CI'] },
    { type: 'script' as const, nom: 'scripts/b.mjs', fichier: 'scripts/b.mjs', appels: [] },
    { type: 'étape' as const, nom: 'test : c', fichier: 'tests/run.mjs', appels: ['test'] },
  ]
  const first = inventoryMeasure(tools, {
    dates: { 'pnpm a': '2026-12-01', 'scripts/b.mjs': '2026-11-30' },
    base: { date: '2026-12-08', total: 232 },
  })
  assert.deepEqual(first.chiffres, {
    commandes: 1,
    scripts: 1,
    etapes: 1,
    total: 3,
    sans_appel: 1,
    citations_cassees: 0,
  })
  assert.equal(first.ok, true)
  assert.deepEqual(first.constats, [
    { constat: 'appelé par rien', type: 'script', nom: 'scripts/b.mjs', modifie: '2026-11-30' },
  ])
  assert.match(first.notes.join('\n'), /Base du 2026-12-08 .*232 outils, -229 depuis/)
  assert.deepEqual(first.tableau.lignes[1], [
    'script',
    '`scripts/b.mjs`',
    '**rien**',
    '2026-11-30',
    '—',
  ])
  const next = inventoryMeasure(tools.slice(0, 2), {
    before: { inventaire: [{ nom: 'pnpm a' }, { nom: 'pnpm retiree' }] },
    broken: [{ fichier: 'AGENTS.md', citation: 'pnpm retiree' }],
  })
  assert.equal(next.ok, false)
  assert.match(next.notes.join('\n'), /Nouveaux .*scripts\/b\.mjs/)
  assert.match(next.notes.join('\n'), /Retirés .*pnpm retiree/)
  assert.equal(next.constats[0]?.constat, 'citation d’une commande qui n’existe pas')
})

// Tâche T, 10 December 2026: six scripts in use were counted « appelés par rien » — the tools that
// pnpm audits calls by their short name, and the libraries only the tests or a configuration import.
void test('a tool pnpm audits names, or a script only tests and configurations import, is called', () => {
  const tools = inventory({
    packages: [{ dir: 'mobile', scripts: {} }],
    files: [
      {
        path: 'scripts/qualite/audits.mjs',
        text: "tool('Images sans srcset', 'images'),\n    tool('Tables sans purge', 'conservation', ['--x']),",
      },
      { path: 'scripts/qualite/images.mjs', text: '' },
      { path: 'scripts/qualite/conservation.mjs', text: '' },
      { path: 'mobile/scripts/textes-en-dur.mjs', text: '' },
      { path: 'scripts/oublie.mjs', text: '' },
    ],
    importers: [
      {
        path: 'mobile/__tests__/support/textes-en-dur.ts',
        text: "import { leftInCode } from '../../scripts/textes-en-dur.mjs'",
      },
    ],
  })
  const callers = (name: string) => tools.find((tool) => tool.nom === name)?.appels
  assert.deepEqual(callers('scripts/qualite/images.mjs'), ['audits'])
  assert.deepEqual(callers('scripts/qualite/conservation.mjs'), ['audits'])
  assert.deepEqual(callers('mobile/scripts/textes-en-dur.mjs'), [
    'importé par mobile/__tests__/support/textes-en-dur.ts',
  ])
  assert.deepEqual(callers('scripts/oublie.mjs'), [])
})

// Revue des outils du 13 décembre 2026 : « on ne sait pas si gitleaks, squawk, jscpd ou la
// complexité ont déjà arrêté une branche ». The pre-lot writes each step's result; the counter
// shows the last red day of each step.
void test('a pre-lot step’s last red day, from the one place of results', () => {
  const reds = lastReds([
    {
      kind: 'etape',
      source: 'prelot',
      name: 'secrets (gitleaks)',
      ok: false,
      at: '2026-12-10T09:00:00Z',
    },
    {
      kind: 'etape',
      source: 'prelot',
      name: 'secrets (gitleaks)',
      ok: false,
      at: '2026-12-12T23:30:00Z',
    },
    {
      kind: 'etape',
      source: 'prelot',
      name: 'secrets (gitleaks)',
      ok: true,
      at: '2026-12-13T09:00:00Z',
    },
    { kind: 'etape', source: 'prelot', name: 'complexité', ok: true, at: '2026-12-13T09:00:00Z' },
    { kind: 'suite', commit: 'abc', at: '2026-12-13T09:00:00Z' },
    { file: 'tests/x.test.ts', ok: false, at: '2026-12-13T09:00:00Z' },
  ])
  // 23 h 30 UTC on 12 December is already the 13th in Paris.
  assert.deepEqual(reds, { 'prelot : secrets (gitleaks)': '2026-12-13' })
  const tools = [
    {
      type: 'étape' as const,
      nom: 'prelot : secrets (gitleaks)',
      fichier: 'scripts/prelot.mjs',
      appels: ['prelot'],
    },
    {
      type: 'étape' as const,
      nom: 'prelot : complexité',
      fichier: 'scripts/prelot.mjs',
      appels: ['prelot'],
    },
  ]
  const measure = inventoryMeasure(tools, { reds })
  assert.deepEqual(
    measure.tableau.lignes.map((line) => line[4]),
    ['2026-12-13', 'aucun noté'],
  )
  assert.equal(measure.inventaire[0]?.dernier_rouge, '2026-12-13')
})
