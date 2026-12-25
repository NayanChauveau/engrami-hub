// pnpm audits: every quality tool in one report (scripts/qualite/audits.mjs).
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import * as prettier from 'prettier'
import {
  byArea,
  heavySteps,
  moved,
  releaseBase,
  render,
  fingerprint,
  reportsFolder,
  SITE_AUDIT,
  steps,
  TOOL_FILES,
  writeReport,
} from '../scripts/qualite/audits.mjs'
import { measures } from '../scripts/audit/measures.mjs'
import { parisDay } from '../scripts/qualite/outils.mjs'

void test('every tool, ZAP only with a URL, the access inventory against the previous one, then the site’s steps', () => {
  const plain = steps({ measures: '/m' })
  assert.deepEqual(
    plain.map((step) => step.outil),
    [
      'secrets',
      'dependances',
      'semgrep',
      'migrations',
      'copies',
      'complexite',
      'acces',
      'inventaire',
      'index-base',
      'conservation',
      'images',
      'trivy',
      'knip',
    ],
  )
  for (const step of plain.slice(0, 11))
    assert.deepEqual(step.commande.slice(-2), ['--json', `/m/${step.outil}.json`])
  const full = steps({
    measures: '/m',
    url: 'http://localhost:3000',
    previous: '/m/avant.json',
    inventory: '/m/inventaire-avant.json',
    site: [
      { nom: 'carte des règles', commande: ['node', 'scripts/regles-verifier.mjs', '--statique'] },
    ],
  })
  assert.ok(
    full.some((step) => step.outil === 'zap' && step.commande.includes('http://localhost:3000')),
  )
  assert.ok(full.find((step) => step.outil === 'acces')?.commande.includes('/m/avant.json'))
  assert.ok(
    full.find((step) => step.outil === 'inventaire')?.commande.includes('/m/inventaire-avant.json'),
  )
  assert.equal(full.at(-1)?.nom, 'carte des règles')
})

void test('the previous release: the previous report’s commit, else the last release merge', () => {
  assert.equal(
    releaseBase({ commit: 'abc' }, () => 'zzz'),
    'abc',
  )
  assert.equal(
    releaseBase(null, () => 'def\n'),
    'def',
  )
  assert.equal(
    releaseBase(null, () => ''),
    null,
  )
})

void test('the files changed, by area, the largest first', () => {
  assert.deepEqual(
    byArea([
      'src/modules/sales/a.ts',
      'src/modules/sales/b.ts',
      'mobile/src/app/x.tsx',
      'README.md',
      'scripts/y.mjs',
    ]).map(([area, files]) => [area, files.length]),
    [
      ['src/modules/sales', 2],
      ['.', 1],
      ['mobile/src/app', 1],
      ['scripts', 1],
    ],
  )
})

void test('the report: blocking first, figures beside the previous report’s, then the changed files', () => {
  const result = (outil: string, ok: boolean, chiffres: Record<string, number>) => ({
    nom: outil,
    outil,
    ok,
    code: ok ? 0 : 1,
    mesure: { chiffres, constats: ok ? [] : [{ paquet: 'x@1', id: 'GHSA-1' }] },
    sortie: '',
  })
  assert.deepEqual(moved({ clones: 90, lignes: 10 }, { clones: 92, lignes: 10 }), [
    'clones 92 → 90',
  ])
  const text = render(
    {
      date: '2026-12-13',
      commit: 'b'.repeat(40),
      base: 'a'.repeat(40),
      results: [
        result('copies', true, { clones: 90 }),
        result('dependances', false, { bloquantes: 1 }),
      ],
      changed: ['src/modules/sales/a.ts'],
    },
    {
      date: '2026-12-06',
      commit: 'a'.repeat(40),
      resultats: [result('copies', true, { clones: 92 })],
    },
  )
  assert.ok(
    text.indexOf('## À traiter d’abord') < text.indexOf('**dependances** : constats bloquants'),
  )
  assert.match(text, /\| copies \| ok \| clones 90 \| clones 92 → 90 \|/)
  assert.match(text, /- x@1 · GHSA-1/)
  assert.match(text, /\*\*src\/modules\/sales\*\* \(1\)/)
  assert.match(text, /comparé au rapport du 2026-12-06/)
})

void test('the measures that need a base, a build or an emulator: skipped with their command, run when asked', () => {
  const skipped = heavySteps({ avec: [], perf: '/p', siteAudit: true })
  assert.deepEqual(
    skipped.map((step) => [step.outil, step.commande, step.saute?.split(' : ').at(-1)]),
    [
      ['perf-suite', undefined, 'pnpm audits --avec suite'],
      ['perf-base', undefined, 'pnpm audits --avec base'],
      ['perf-site', undefined, 'pnpm audits --avec site'],
    ],
  )
  const asked = heavySteps({ avec: ['suite', 'base'], perf: '/p', siteAudit: false })
  assert.deepEqual(
    asked.map((step) => step.commande),
    [
      ['node', 'tests/run.mjs', '--group=database,web,performance'],
      ['node', 'scripts/audit/database.mjs', '--sortie', '/p/base.json'],
    ],
  )
  assert.deepEqual(asked[0]?.env, { AUDIT_MESURES: '/p' })
  assert.deepEqual(heavySteps({ avec: ['tout'], perf: '/p', siteAudit: true }).at(-1)?.commande, [
    'node',
    SITE_AUDIT,
    '--dossier',
    '/p',
  ])
})

void test('one report: the skipped steps, a tool’s whole table, and the performance measures compared', () => {
  const metric = (value: number) => ({
    id: 'base.bytes',
    label: 'Base',
    value,
    unit: 'bytes',
    better: 'lower' as const,
  })
  const at = new Date('2026-12-10T08:00:00Z')
  const text = render(
    {
      date: '2026-12-15',
      commit: 'c'.repeat(40),
      base: null,
      results: [
        {
          nom: 'Outils du dépôt',
          outil: 'inventaire',
          ok: true,
          code: 0,
          sortie: '',
          mesure: {
            chiffres: { total: 2 },
            constats: [],
            notes: ['Base du 2026-12-08 : 232 outils.'],
            tableau: { colonnes: ['Type', 'Outil'], lignes: [['commande', '`pnpm a|b`']] },
          },
        },
        {
          nom: 'Base de développement',
          outil: 'perf-base',
          ok: true,
          code: 0,
          sortie: '',
          mesure: null,
          saute: 'demande la base : pnpm audits --avec base',
        },
      ],
      changed: [],
      perf: {
        date: '2026-12-15',
        commit: 'c',
        sources: [measures('base', 'Base de données', { metrics: [metric(2048)], now: at })],
      },
      perfErrors: ['casse.json : JSON illisible.'],
    },
    {
      date: '2026-12-08',
      commit: 'a'.repeat(40),
      resultats: [],
      perf: {
        date: '2026-12-08',
        commit: 'a',
        sources: [measures('base', 'Base de données', { metrics: [metric(1024)], now: at })],
      },
    },
  )
  assert.match(
    text,
    /## Sautés\n\n- \*\*Base de développement\*\* : demande la base : pnpm audits --avec base/,
  )
  assert.doesNotMatch(text, /\| Base de développement \|/)
  assert.match(text, /> Base du 2026-12-08 : 232 outils\./)
  assert.match(text, /\| commande \| `pnpm a\\\|b` \|/)
  assert.match(text, /## Performances \(mesures\)[\s\S]*### Base de données/)
  assert.match(text, /\| Base \| 2 Ko \| 1 Ko \| \*\*\+100 %\*\* \|/)
  assert.match(text, /### Mesures refusées\n\n- casse\.json/)
})

// Release of 13 December 2026: a grave finding of the measures (the app's export without its
// Android JavaScript) stayed in the measures' section, and « À traiter d’abord » said nothing.
void test('a grave finding of the measures is at the top of the report, like a tool in failure', () => {
  const text = render(
    {
      date: '2026-12-15',
      commit: 'c'.repeat(40),
      base: null,
      results: [],
      changed: [],
      perf: {
        date: '2026-12-15',
        commit: 'c',
        sources: [
          measures('app-paquet', 'Paquet de l’app', {
            findings: [{ level: 'grave', text: 'android : aucun JavaScript dans l’export.' }],
            now: new Date('2026-12-15T08:00:00Z'),
          }),
        ],
      },
    },
    null,
  )
  assert.match(
    text,
    /## À traiter d’abord\n\n- \*\*Paquet de l’app\*\* : android : aucun JavaScript dans l’export\./,
  )
  assert.doesNotMatch(text, /Rien de bloquant/)
})

void test('the report’s day is Paris’s, the release’s too', () => {
  assert.equal(parisDay(new Date('2026-12-09T23:30:00Z')), '2026-12-10')
})

void test('the report is written in the repository’s format: pnpm format:check passes on it as is', async () => {
  // First release, 8 December 2026: the .json, one array value per line, failed format:check.
  // The folder is inside the repository, so Prettier reads the site's own options there.
  const reports = mkdtempSync(join(process.cwd(), '.test-audits-'))
  try {
    const report = {
      date: '2026-12-15',
      commit: 'b'.repeat(40),
      base: 'a'.repeat(40),
      results: [
        {
          nom: 'Failles des dépendances (osv-scanner)',
          outil: 'dependances',
          ok: false,
          code: 1,
          mesure: { constats: [{ paquet: 'next@15.0.0', corrige: ['14.0.2', '13.0.7'] }] },
          sortie: 'journal',
        },
      ],
      changed: ['src/modules/sales/a.ts', 'scripts/release.mjs'],
      perf: null,
    }
    const files = await writeReport(reports, report, null)
    assert.deepEqual(
      files.map((file) => file.slice(reports.length + 1)),
      ['2026-12-15.md', '2026-12-15.json'],
    )
    for (const file of files) {
      const options = (await prettier.resolveConfig(file)) ?? {}
      const text = readFileSync(file, 'utf8')
      assert.ok(
        await prettier.check(text, { ...options, filepath: file }),
        `${file} : pas au format`,
      )
    }
    const json = files[1] ?? ''
    const written = JSON.parse(readFileSync(json, 'utf8')) as {
      resultats: { sortie?: string; mesure: { constats: { corrige: string[] }[] } }[]
    }
    assert.deepEqual(written.resultats[0]?.mesure.constats[0]?.corrige, ['14.0.2', '13.0.7'])
    assert.equal(written.resultats[0].sortie, undefined)
    // The proof holds: JSON.stringify alone, as before, is refused.
    const raw = `${JSON.stringify(written, null, 2)}\n`
    const options = (await prettier.resolveConfig(json)) ?? {}
    assert.equal(await prettier.check(raw, { ...options, filepath: json }), false)
  } finally {
    rmSync(reports, { recursive: true, force: true })
  }
})

// First release, 8 December 2026: the audits again in full for one line of the CI; release of
// 13 December 2026: again in full for one Lighthouse page (repasse des outils, morceau 2).
void test('a step runs again only when a file it reads changed, whatever the day', () => {
  const tools = [
    ...steps({ measures: '/m', url: 'http://localhost:3000' }),
    ...heavySteps({ avec: ['tout'], perf: '/p', siteAudit: true }),
  ].map((step) => step.outil)
  const line = (path: string, blob = 'a'.repeat(40)) => `100644 blob ${blob}\t${path}`
  const tree = [
    'docs/notes.md',
    '.github/workflows/ci.yml',
    'src/modules/orders/domain/order.ts',
    'pnpm-lock.yaml',
    'src/migrations/20261208_vente.ts',
    'mobile/src/app/index.tsx',
  ].map((path) => line(path))
  const key = (outil: string, lines: string[]) =>
    fingerprint({ outil, command: ['x'], tree: lines })
  const rerun = (changed: string) =>
    tools.filter(
      (tool) =>
        key(tool, tree) !==
        key(
          tool,
          tree.map((each) =>
            each.endsWith(`\t${changed}`) ? line(changed, 'b'.repeat(40)) : each,
          ),
        ),
    )
  // Those that read every file, or that nobody can tell, always run again.
  const always = ['secrets', 'inventaire', 'zap', 'trivy']
  assert.deepEqual(rerun('docs/notes.md'), always, 'a documentation commit')
  assert.deepEqual(
    rerun('.github/workflows/ci.yml'),
    [...always.slice(0, 1), 'semgrep', ...always.slice(1)],
    'a CI setting',
  )
  assert.deepEqual(
    rerun('src/modules/orders/domain/order.ts'),
    tools.filter((tool) => !['dependances', 'migrations', 'perf-site'].includes(tool)),
    'a file of the sales module',
  )
  assert.ok(rerun('pnpm-lock.yaml').includes('dependances'))
  assert.ok(rerun('src/migrations/20261208_vente.ts').includes('migrations'))
  assert.ok(rerun('mobile/src/app/index.tsx').includes('perf-site'))
  // The audits' own code, the command and what a step compares with count for every step.
  const withTool = [...tree, line('scripts/qualite/semgrep.mjs')]
  assert.notEqual(
    key('migrations', withTool),
    key('migrations', [...tree, line('scripts/qualite/semgrep.mjs', 'c'.repeat(40))]),
  )
  assert.notEqual(
    key('migrations', tree),
    fingerprint({ outil: 'migrations', command: ['y'], tree }),
  )
  assert.notEqual(
    fingerprint({ outil: 'acces', command: ['x'], tree, extra: '{"routes":1}' }),
    fingerprint({ outil: 'acces', command: ['x'], tree, extra: '{"routes":2}' }),
  )
  for (const tool of Object.keys(TOOL_FILES)) assert.ok(tools.includes(tool), `${tool} is a tool`)
})

void test('a report that kept results says which tools ran again', () => {
  const text = render(
    {
      date: '2026-12-15',
      commit: 'a'.repeat(40),
      base: null,
      results: [],
      changed: [],
      reprise: { rejoues: ['secrets', 'semgrep'] },
    },
    null,
  )
  assert.match(text, /Repris par empreinte : rejoués, secrets, semgrep ;/)
})

// The reports' folder comes from the site's settings, its slug from site.config.json: never a
// site's name written in the kit nor in audits.site.json (tests/site-values.test.ts).
void test('the reports go where the site says, its slug filled in, else in the repository', () => {
  assert.equal(reportsFolder('/ici', { rapports: '../<slug>/x' }, '/code', 'mon-site'), '/ici')
  assert.equal(
    reportsFolder(
      undefined,
      { rapports: '../<slug>/docs/audits/outils' },
      '/code/site',
      'mon-site',
    ),
    '/code/mon-site/docs/audits/outils',
  )
  assert.equal(reportsFolder(undefined, {}, '/code/site', 'mon-site'), 'docs/audits/outils')
})
