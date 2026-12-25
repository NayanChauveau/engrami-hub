// scripts/instables.mjs: `pnpm test --instables` reads the « Test instable » annotations of the
// recent CI runs and adds the new ones to tests/INSTABLES.md, the list followed until zero.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addSightings, fromAnnotations } from '../scripts/instables.mjs'

const run = {
  url: 'https://github.com/o/r/actions/runs/42',
  createdAt: '2026-12-04T11:17:00Z',
  branch: 'release/2026-12-04',
}
const annotation = {
  path: 'tests/e2e/site.spec.ts',
  start_line: 286,
  title: 'Test instable',
  message: 'site.spec.ts › « Comptes de test » (échoué puis réussi à la relance : Timeout 20000ms)',
}

void test('only the flaky annotations count, with their run', () => {
  const other = { ...annotation, title: 'Something else' }
  assert.deepEqual(fromAnnotations(run, [annotation, other]), [
    {
      day: '2026-12-04',
      where: 'tests/e2e/site.spec.ts:286',
      what: 'site.spec.ts › « Comptes de test » (échoué puis réussi à la relance : Timeout 20000ms)',
      run: run.url,
      branch: 'release/2026-12-04',
    },
  ])
})

const empty = `# Tests instables

Intro.

| Vu le | Où | Test | Passage | État |
| --- | --- | --- | --- | --- |
`

void test('a new sighting is added once, a known one is not repeated', () => {
  const sightings = fromAnnotations(run, [annotation])
  const once = addSightings(empty, sightings)
  assert.match(
    once,
    /\| 2026-12-04 \| tests\/e2e\/site\.spec\.ts:286 \| site\.spec\.ts › « Comptes de test » \(échoué puis réussi à la relance : Timeout 20000ms\) \| \[42\]\(https:\/\/github\.com\/o\/r\/actions\/runs\/42\) \(release\/2026-12-04\) \| à corriger \|/,
  )
  assert.equal(addSightings(once, sightings), once)
  assert.equal(once.split('\n').filter((line) => line.includes('runs/42')).length, 1)
})

void test('a pipe in a message does not break the table', () => {
  const sightings = fromAnnotations(run, [{ ...annotation, message: 'a | b' }])
  assert.match(addSightings(empty, sightings), /\| a \\\| b \|/)
})

void test('the list without its table is refused rather than rewritten', () => {
  assert.throws(() => addSightings('# Tests instables\n', []), /tableau/)
})
