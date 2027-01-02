// The browser journeys in parts of equal duration (tests/support/browser-parts.mjs): one CI part
// took over 10 minutes while the two others took 7, Playwright's --shard counting tests in file
// order (8 December 2026).
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  browserParts,
  journeyFiles,
  MEASURED_RUNS,
  measuredDurations,
  parseShard,
  partArgs,
  readDurations,
  splitByDuration,
} from './support/browser-parts.mjs'
import { partsReport } from './support/browser-parts.mjs'

const site = (files: Record<string, string>) => {
  const root = mkdtempSync(join(tmpdir(), 'browser-parts-'))
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  return root
}

void test('the heaviest journeys first, each to the lightest part: parts of near equal time', () => {
  // As on 8 December 2026: one long journey and many short ones.
  const durations = { 'a.spec.ts': 200, 'b.spec.ts': 120, 'c.spec.ts': 110, 'd.spec.ts': 60 }
  for (const name of ['e', 'f', 'g', 'h', 'i', 'j'])
    Object.assign(durations, { [`${name}.spec.ts`]: 20 })
  const parts = splitByDuration(Object.keys(durations), durations, 3)
  const seconds = parts.map((part) => part.seconds)
  assert.equal(
    seconds.reduce((a, b) => a + b, 0),
    610,
  )
  assert.ok(Math.max(...seconds) - Math.min(...seconds) <= 20, seconds.join(', '))
  // Every file in exactly one part.
  assert.deepEqual(parts.flatMap((part) => part.files).sort(), Object.keys(durations).sort())
})

void test('the same files and durations always give the same parts, whatever their order', () => {
  const durations = { 'x.spec.ts': 10, 'y.spec.ts': 10, 'z.spec.ts': 10, 'w.spec.ts': 10 }
  const one = splitByDuration(['x.spec.ts', 'y.spec.ts', 'z.spec.ts', 'w.spec.ts'], durations, 2)
  const two = splitByDuration(['w.spec.ts', 'z.spec.ts', 'y.spec.ts', 'x.spec.ts'], durations, 2)
  assert.deepEqual(one, two)
})

void test('a journey not measured yet weighs the median of the others, or 30 s without any', () => {
  const [part] = splitByDuration(
    ['new.spec.ts', 'a.spec.ts', 'b.spec.ts', 'c.spec.ts'],
    { 'a.spec.ts': 10, 'b.spec.ts': 40, 'c.spec.ts': 100 },
    1,
  )
  assert.equal(part?.seconds, 190)
  assert.equal(splitByDuration(['a.spec.ts', 'b.spec.ts'], {}, 1)[0]?.seconds, 60)
})

void test('more parts than journeys: the parts left have no file', () => {
  const parts = splitByDuration(['a.spec.ts'], {}, 3)
  assert.deepEqual(
    parts.map((part) => part.files.length),
    [1, 0, 0],
  )
})

void test('--shard=<part>/<total>: a part within the total', () => {
  assert.deepEqual(parseShard('2/3'), { index: 2, total: 3 })
  for (const wrong of ['0/3', '4/3', '2', 'a/b', '2/0']) assert.throws(() => parseShard(wrong))
  assert.throws(() => splitByDuration([], {}, 0))
})

void test('the journeys of a site, its durations, and the part each CI job runs', () => {
  const root = site({
    'tests/e2e/site.spec.ts': '',
    'tests/e2e/other-site.spec.ts': '',
    'tests/e2e/deep/journey.spec.ts': '',
    'tests/e2e/support.ts': '',
    'tests/e2e/durees.json': JSON.stringify({ 'site.spec.ts': 100, 'deep/journey.spec.ts': 50 }),
  })
  try {
    assert.deepEqual(journeyFiles(root), [
      'deep/journey.spec.ts',
      'other-site.spec.ts',
      'site.spec.ts',
    ])
    const parts = browserParts(root, 2)
    assert.deepEqual(
      parts.map((part) => [part.index, part.total, part.files]),
      [
        [1, 2, ['site.spec.ts']],
        [2, 2, ['deep/journey.spec.ts', 'other-site.spec.ts']],
      ],
    )
    // The folder keeps Playwright's filter on site.spec.ts from selecting other-site.spec.ts.
    const [first] = parts
    assert.ok(first)
    assert.deepEqual(partArgs(first), ['tests/e2e/site.spec.ts'])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

void test('a durations file that is not seconds by file stops the suite', () => {
  for (const content of ['[]', '{"a.spec.ts": "12"}', '{"a.spec.ts": -1}']) {
    const root = site({ 'tests/e2e/durees.json': content })
    try {
      assert.throws(() => readDurations(root), /durees\.json/)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }
  assert.deepEqual(readDurations(site({})), {})
})

void test('durations written from the latest whole run of each file; the others kept or dropped', () => {
  const line = (file: string, run: string, at: string, duration?: number) => ({
    title: 't',
    line: 1,
    outcome: 'expected',
    code: 'c',
    file: `tests/e2e/${file}`,
    run,
    at,
    ...(duration === undefined ? {} : { duration }),
  })
  const entries = [
    line('a.spec.ts', 'old', '2026-12-08T10:00:00.000Z', 90_000),
    line('a.spec.ts', 'new', '2026-12-09T10:00:00.000Z', 20_000),
    line('a.spec.ts', 'new', '2026-12-09T10:00:00.000Z', 15_400),
    // Some journeys only, or slowed: no duration, never counted.
    line('a.spec.ts', 'some', '2026-12-09T11:00:00.000Z'),
    line('b.spec.ts', 'new', '2026-12-09T10:00:00.000Z', 200),
    // A unit test of the same history: not a journey.
    { ...line('x', 'new', '2026-12-09T10:00:00.000Z', 5000), file: 'tests/x.test.ts' },
  ]
  assert.deepEqual(
    measuredDurations(entries, ['a.spec.ts', 'b.spec.ts', 'hand.spec.ts'], {
      'hand.spec.ts': 216,
      'gone.spec.ts': 40,
    }),
    // a: the median of its runs (90 s and 35.4 s), never one loaded run alone.
    { 'a.spec.ts': 63, 'b.spec.ts': 1, 'hand.spec.ts': 216 },
  )
  // A journey the site runs as a stage of its own keeps the stage's weight, written by hand.
  assert.deepEqual(
    measuredDurations(entries, ['a.spec.ts', 'b.spec.ts'], { 'b.spec.ts': 55 }, ['b.spec.ts']),
    { 'a.spec.ts': 63, 'b.spec.ts': 55 },
  )
  // Only the MEASURED_RUNS latest runs count: an old slow run leaves the median.
  const many = [
    line('c.spec.ts', 'r0', '2026-12-01T10:00:00.000Z', 900_000),
    ...[1, 2, 3, 4, 5].map((day) =>
      line('c.spec.ts', `r${String(day)}`, `2026-12-0${String(day + 1)}T10:00:00.000Z`, 10_000),
    ),
  ]
  assert.equal(MEASURED_RUNS, 5)
  assert.deepEqual(measuredDurations(many, ['c.spec.ts'], {}), { 'c.spec.ts': 10 })
})

void test('pnpm test --durees shows the parts its durations give', () => {
  assert.match(
    partsReport({ 'a.spec.ts': 10, 'b.spec.ts': 10 }, undefined, 2),
    /part 2\/2 : 10 s, 1 fichiers/,
  )
})

void test('tests/run.mjs splits the browser group with these parts, one CI job each', () => {
  const runner = readFileSync('tests/run.mjs', 'utf8')
  // Never Playwright's own --shard, which counts tests in file order.
  assert.doesNotMatch(runner, /`--shard=\$\{shard\}`/)
  assert.match(runner, /parseShard\(shard\)/)
  assert.match(runner, /browserParts\('\.', 1\)/)
  // CI: one part per job, BROWSER_SHARDS of them (scripts/moteur.mjs).
  assert.match(runner, /parseShard\(shard\)/)
  assert.match(runner, /partArgs\(part\)/)
  // One stage after the other, here as in CI: the side by side mode left on 14 December 2026.
  assert.doesNotMatch(runner, /TEST_PARALLEL|localParts|Promise\.allSettled/)
  assert.match(runner, /--parallele est retiré/)
  // The journeys run on the production build, made once per run before the browser lane (série
  // 62, 29 December 2026: one next dev for the group kept every route it compiled, killed past
  // 9 GB). A part serves it with next start; its own folder stays for the site's next dev stages
  // (the pseudo-language), beside the build's, which `pnpm build` empties as it starts.
  assert.match(
    runner,
    /\['web', 'performance', 'browser'\],\s*'Build de production sans base disponible'/,
  )
  assert.match(runner, /inOrder\(\[serverLane, browserLane\]\)/)
  assert.doesNotMatch(runner, /NEXT_DIST_DIR: `\$\{partBuild\}\/browser`/)
  const part = runner.slice(
    runner.indexOf('const browserPart = '),
    runner.indexOf('const browserLane = '),
  )
  assert.match(part, /withServer\('start', env/)
  assert.doesNotMatch(part, /withServer\('dev'/)
  assert.match(part, /COMMERCE_SIMULATED_LOCAL_PRODUCTION: 'true'/)
  assert.match(runner, /const partBuild = `\$\{build\}-browser-\$\{part\.index\}`/)
})
