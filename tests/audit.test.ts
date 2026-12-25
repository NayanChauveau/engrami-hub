// The performance measures of the release audit (scripts/audit/, pnpm audits --avec …): pure parts, no database, no
// build, no browser.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  baseMeasures,
  foreignKeysWithoutIndex,
  mergeStatements,
  queryMeasures,
  redact,
  repeatedQueries,
  sequentialTables,
  slowQueries,
} from '../scripts/audit/database.mjs'
import {
  collect,
  compare,
  format,
  graveFindings,
  measures,
  problems,
  render,
} from '../scripts/audit/measures.mjs'
import { AUDIT_EXTENSION_SQL, auditPostgresArgs } from '../scripts/audit/suite.mjs'
import { readBuild, webMeasures } from '../scripts/audit/web.mjs'
import { auditMeasures, type BudgetPage, type Measure } from './support/performance-budget'

const now = new Date('2026-12-10T08:00:00Z')
const read = (path: string) => readFileSync(path, 'utf8')
const metric = (
  id: string,
  value: number,
  better: 'lower' | 'higher' = 'lower',
  unit = 'bytes',
) => ({
  id,
  label: id,
  value,
  unit,
  better,
})

void test('une mesure se vérifie : source, titre, unités, sens, identifiants uniques', () => {
  const good = measures('base', 'Base', { metrics: [metric('a', 1)], now })
  assert.deepEqual(problems(good, 'base.json'), [])
  const wrong = problems(
    {
      source: 'Base!',
      title: '',
      metrics: [metric('a', 1), metric('a', 2), { ...metric('b', Number.NaN), unit: 'kg' }],
      findings: [{ level: 'urgent', text: 'x' }],
    },
    'x.json',
  ).join('\n')
  for (const expected of [
    '« source »',
    '« title »',
    'deux fois',
    '« value »',
    '« unit »',
    'constat',
  ])
    assert.ok(wrong.includes(expected), expected)
})

void test('la comparaison dit mieux, pire, stable ou nouveau, selon le sens de la mesure', () => {
  const rows = compare(
    [
      metric('poids', 130),
      metric('stable', 104),
      metric('score', 0.82, 'higher', 'score'),
      metric('score-stable', 0.93, 'higher', 'score'),
      metric('nouveau', 5),
      metric('zero', 3, 'lower', 'count'),
    ],
    [
      metric('poids', 100),
      metric('stable', 100),
      metric('score', 0.95, 'higher', 'score'),
      metric('score-stable', 0.95, 'higher', 'score'),
      metric('zero', 0, 'lower', 'count'),
    ],
  )
  assert.deepEqual(
    rows.map((row) => [row.metric.id, row.verdict]),
    [
      ['poids', 'pire'],
      ['stable', 'stable'],
      ['score', 'pire'],
      ['score-stable', 'stable'],
      ['nouveau', 'nouveau'],
      ['zero', 'pire'],
    ],
  )
  assert.equal(
    compare([metric('lcp', 900, 'lower', 'ms')], [metric('lcp', 1500, 'lower', 'ms')])[0]?.verdict,
    'mieux',
  )
})

void test('les valeurs se lisent en français : Ko, Mo, s, points', () => {
  assert.equal(format(512, 'bytes'), '512 o')
  assert.equal(format(250 * 1024, 'bytes'), '250 Ko')
  assert.equal(format(3.5 * 1024 * 1024, 'bytes'), '3,5 Mo')
  assert.equal(format(850, 'ms'), '850 ms')
  assert.equal(format(2500, 'ms'), '2,50 s')
  assert.equal(format(0.93, 'score'), '93/100')
})

void test('le rapport montre d’abord les graves et les reculs, puis chaque source', () => {
  const previous = {
    date: '2026-12-03',
    commit: 'aaa',
    sources: [
      measures('base', 'Base de données', { metrics: [metric('base.bytes', 500)], now }),
      measures('ancienne', 'Ancienne source', { now }),
    ],
  }
  const report = {
    date: '2026-12-10',
    commit: 'bbb',
    sources: [
      measures('base', 'Base de données', {
        metrics: [metric('base.bytes', 900)],
        findings: [
          { level: 'grave', text: 'Index manquant | sur la grosse table' },
          { level: 'info', text: 'Pour mémoire' },
        ],
        notes: ['Base de démo.'],
        now,
      }),
    ],
  }
  const text = render(report, previous)
  assert.match(text, /Comparé au rapport du 2026-12-03 \(`aaa`\)/)
  assert.match(text, /1 constat\(s\) grave\(s\), 1 mesure\(s\) en recul/)
  assert.match(
    text,
    /## Ce qui a reculé[\s\S]*\| Base de données \| base\.bytes \| 500 o \| 900 o \| \+80 % \|/,
  )
  assert.match(text, /\*\*Grave\*\* : Index manquant \| sur la grosse table/)
  assert.match(text, /absentes cette fois : ancienne/)
  assert.match(text, /> Base de démo\./)
  assert.match(render(report, null), /Premier rapport : rien à comparer\./)
  assert.doesNotMatch(render(report, null), /Ce qui a reculé/)
})

void test('clés étrangères sans index : seules celles qu’aucun index ne commence par leurs colonnes', () => {
  const keys = [
    { table: 'artworks', name: 'artworks_artist_fk', columns: [2], names: ['artist_id'] },
    { table: 'sales', name: 'sales_artwork_fk', columns: [3], names: ['artwork_id'] },
    { table: 'rels', name: 'rels_pair_fk', columns: [2, 3], names: ['parent', 'path'] },
    { table: 'rels', name: 'rels_other_fk', columns: [4], names: ['other'] },
  ]
  const indexes = [
    { table: 'artworks', columns: [2, 5] },
    { table: 'sales', columns: [1, 3] },
    { table: 'rels', columns: [3, 2] },
    { table: 'other', columns: [4] },
  ]
  assert.deepEqual(
    foreignKeysWithoutIndex(keys, indexes).map((key) => key.name),
    ['sales_artwork_fk', 'rels_other_fk'],
  )
})

void test('tables lues en entier : seulement les grandes, lues plus souvent sans index', () => {
  assert.deepEqual(
    sequentialTables([
      { table: 'petite', seqScan: 900, idxScan: 0, rows: 20 },
      { table: 'grande', seqScan: 50, idxScan: 10, rows: 5000 },
      { table: 'indexee', seqScan: 5, idxScan: 900, rows: 5000 },
    ]).map((table) => table.table),
    ['grande'],
  )
})

void test('requêtes des tests : les migrations et réglages écartés, la même requête additionnée d’une base à l’autre', () => {
  const merged = mergeStatements([
    { query: 'CREATE TABLE x (id int)', calls: 1, totalMs: 5, rows: 0 },
    { query: 'BEGIN', calls: 900, totalMs: 1, rows: 0 },
    { query: 'select set_config($1, $2, $3)', calls: 50, totalMs: 1, rows: 50 },
    { query: 'SELECT * FROM pg_stat_statements', calls: 1, totalMs: 1, rows: 1 },
    { query: 'select "id"  from "media"\n where "id" = $1', calls: 300, totalMs: 30, rows: 300 },
    { query: 'select "id" from "media" where "id" = $1', calls: 100, totalMs: 10, rows: 100 },
    {
      query: 'select * from "artworks" where "artist_id" = $1',
      calls: 400,
      totalMs: 40,
      rows: 4000,
    },
    { query: 'select * from "big" order by "x"', calls: 3, totalMs: 600, rows: 30 },
    { query: 'update "media" set "x" = $1 where "id" = $2', calls: 900, totalMs: 9, rows: 900 },
  ])
  assert.deepEqual(
    merged.map((row) => [row.query, row.calls]),
    [
      ['select "id" from "media" where "id" = $1', 400],
      ['select * from "artworks" where "artist_id" = $1', 400],
      ['select * from "big" order by "x"', 3],
      ['update "media" set "x" = $1 where "id" = $2', 900],
    ],
  )
  // One row per call, again and again: N+1. Ten rows per call is a list, an UPDATE is no read.
  assert.deepEqual(
    repeatedQueries(merged).map((row) => row.query),
    ['select "id" from "media" where "id" = $1'],
  )
  assert.deepEqual(
    slowQueries(merged).map((row) => row.meanMs),
    [200],
  )
  const result = queryMeasures(merged, now)
  assert.deepEqual(problems(result, 'requetes.json'), [])
  assert.equal(result.metrics.find((m) => m.id === 'requetes.repetees')?.value, 1)
  assert.equal(result.metrics.find((m) => m.id === 'requetes.appels')?.value, 1703)
  assert.match(
    result.findings.map((f) => f.text).join('\n'),
    /Répétée : 400 appels, 1 ligne par appel/,
  )
})

void test('la base : tailles, clés sans index et tables lues en entier deviennent des mesures et des constats', () => {
  const result = baseMeasures(
    {
      database: 'app_dev',
      tables: [
        { table: 'media', bytes: 8192, rows: 10, seqScan: 1, idxScan: 9 },
        { table: 'sales', bytes: 65536, rows: 2000, seqScan: 40, idxScan: 2 },
      ],
      keys: [{ table: 'sales', name: 'sales_media_fk', columns: [2], names: ['media_id'] }],
      indexes: [],
      unused: [{ index: 'media_old_idx', table: 'media', bytes: 8192 }],
    },
    now,
  )
  assert.deepEqual(problems(result, 'base.json'), [])
  assert.equal(result.metrics.find((m) => m.id === 'base.bytes')?.value, 73728)
  assert.deepEqual(
    result.metrics.filter((m) => m.id.startsWith('base.table.')).map((m) => m.id),
    ['base.table.sales.bytes', 'base.table.media.bytes'],
  )
  const texts = result.findings.map((f) => `${f.level} ${f.text}`).join('\n')
  assert.match(texts, /attention Clé étrangère sans index : sales\(media_id\)/)
  assert.match(texts, /attention sales \(2000 lignes\) est lue 40 fois en entier/)
  assert.match(texts, /info Index jamais utilisé .* media_old_idx/)
  assert.equal(
    redact('postgresql://app:secret@127.0.0.1:5432/x'),
    'postgresql://app:***@127.0.0.1:5432/x',
  )
})

void test('le paquet web : JS et CSS compressés, les gros fichiers signalés', () => {
  const dir = mkdtempSync(join(tmpdir(), 'audit-web-'))
  try {
    assert.throws(() => readBuild(dir), /pnpm build/)
    mkdirSync(join(dir, 'static/chunks'), { recursive: true })
    writeFileSync(join(dir, 'BUILD_ID'), 'x')
    writeFileSync(join(dir, 'static/chunks/app.js'), 'console.log(1);'.repeat(1000))
    writeFileSync(join(dir, 'static/chunks/app.css'), 'a{color:red}')
    writeFileSync(join(dir, 'static/chunks/app.js.map'), '{}')
    const files = readBuild(dir)
    assert.deepEqual(files.map((f) => f.path).toSorted(), ['chunks/app.css', 'chunks/app.js'])
    const js = files.find((f) => f.path === 'chunks/app.js')
    assert.ok(js && js.gzip < js.bytes)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  const result = webMeasures(
    [
      { path: 'chunks/a.js', bytes: 900_000, gzip: 300_000 },
      { path: 'chunks/b.js', bytes: 10_000, gzip: 3_000 },
      { path: 'chunks/c.css', bytes: 5_000, gzip: 1_000 },
    ],
    '.next',
    now,
  )
  assert.deepEqual(problems(result, 'paquet-web.json'), [])
  assert.equal(result.metrics.find((m) => m.id === 'web.js.gzip')?.value, 303_000)
  assert.equal(result.metrics.find((m) => m.id === 'web.css.gzip')?.value, 1_000)
  assert.deepEqual(
    result.findings.map((f) => f.text.split(' ')[0]),
    ['chunks/a.js'],
  )
})

void test('Lighthouse : chaque page donne ses scores, son LCP, son CLS et son poids, hors budget = grave', () => {
  const result: Measure = {
    scores: { performance: 0.91, accessibility: 1, 'best-practices': 0.96, seo: null },
    lcpMs: 1800,
    cls: 0.02,
    totalBytes: 400_000,
  }
  const page: BudgetPage = { path: '/fr' }
  const audit = auditMeasures([{ page, result, problems: ['LCP 3 s'] }], 3, now)
  assert.deepEqual(problems(audit, 'lighthouse.json'), [])
  assert.deepEqual(
    audit.metrics.map((m) => m.id),
    [
      'lighthouse./fr.performance',
      'lighthouse./fr.accessibility',
      'lighthouse./fr.best-practices',
      'lighthouse./fr.lcp',
      'lighthouse./fr.cls',
      'lighthouse./fr.poids',
    ],
  )
  assert.deepEqual(audit.findings, [{ level: 'grave', text: '/fr hors budget : LCP 3 s' }])
})

void test('les mesures d’un dossier se réunissent, les fichiers faux refusés, et se comparent au rapport précédent', () => {
  const files = [
    {
      name: 'base.json',
      content: JSON.stringify(
        measures('base', 'Base', { metrics: [metric('base.bytes', 2048)], now }),
      ),
    },
    { name: 'doublon.json', content: JSON.stringify(measures('base', 'Base encore', { now })) },
    { name: 'casse.json', content: '{' },
  ]
  const { report, errors } = collect(files, { date: '2026-12-10', commit: 'bbb' })
  assert.equal(errors.length, 2)
  assert.match(errors.join('\n'), /casse\.json : JSON illisible[\s\S]*déjà mesurée/)
  assert.equal(report.sources.length, 1)
  const previous = {
    date: '2026-12-03',
    commit: 'aaa',
    sources: [measures('base', 'Base', { metrics: [metric('base.bytes', 1024)], now })],
  }
  const text = render(report, previous)
  assert.match(text, /Comparé au rapport du 2026-12-03/)
  assert.match(text, /\| Base \| base\.bytes \| 1 Ko \| 2 Ko \| \+100 % \|/)
  assert.deepEqual(collect([], { date: '2026-12-10', commit: 'x' }).report.sources, [])
})

void test('la suite ne change rien sans l’audit ; avec lui, PostgreSQL garde ses statistiques de requêtes', () => {
  assert.deepEqual(auditPostgresArgs(null), [])
  assert.ok(auditPostgresArgs('/m').includes('shared_preload_libraries=pg_stat_statements'))
  const run = read('tests/run.mjs')
  assert.match(run, /\.\.\.auditPostgresArgs\(audit\),/)
  // Run by hand (AUDIT_MESURES=… pnpm test), the folder may not exist yet.
  assert.match(run, /if \(audit\) await mkdir\(audit, \{ recursive: true \}\)/)
  assert.match(run, /'-c',\s+AUDIT_EXTENSION_SQL,/)
  // Never in public: the migrations test compares it with the configuration.
  assert.match(AUDIT_EXTENSION_SQL, /pg_stat_statements SCHEMA audit$/)
  assert.match(run, /PERFORMANCE_JSON: join\(audit, 'lighthouse\.json'\)/)
  assert.match(run, /'scripts\/audit\/web\.mjs',\s+'--build',\s+build/)
  // Read before the container goes, even after a failure.
  assert.ok(
    run.indexOf("'scripts/audit/database.mjs'") < run.indexOf("['rm', '-f', '-v', container]"),
  )
  // One audit command: the measures go through pnpm audits (scripts/qualite/audits.mjs, --avec).
  const scripts = (JSON.parse(read('package.json')) as { scripts: Record<string, string> }).scripts
  assert.equal(scripts['audits'], 'node scripts/qualite/audits.mjs')
  for (const gone of ['audit:perf', 'audit:base', 'audit:rapport'])
    assert.equal(scripts[gone], undefined)
})

// Release of 13 December 2026: the app's Android JavaScript read 0 bytes two releases in a row,
// and the report said « ok » (repasse des outils, morceau 2).
void test('une taille à 0 octet est une mesure qui n’a pas eu lieu : un constat grave', () => {
  const at = { date: '2026-12-14', commit: 'ccc' }
  const file = (metrics: ReturnType<typeof metric>[]) => ({
    name: 'app-paquet.json',
    content: JSON.stringify(measures('app-paquet', 'Paquet de l’app', { metrics, now })),
  })
  const { report } = collect([file([metric('app.android.js.bytes', 0)])], at)
  assert.deepEqual(graveFindings(report), [
    {
      title: 'Paquet de l’app',
      text: 'app.android.js.bytes : 0 octet, une mesure qui n’a pas eu lieu.',
    },
  ])
  assert.deepEqual(graveFindings(collect([file([metric('app.ios.js.bytes', 10)])], at).report), [])
  assert.deepEqual(graveFindings(null), [])
})
