// osv-scanner: known flaws of the libraries, a ratchet against main (scripts/qualite/dependances.mjs).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { added, blocking, flaws } from '../scripts/qualite/dependances.mjs'

const report = {
  results: [
    {
      packages: [
        {
          package: { name: 'cross-spawn', version: '7.1.0' },
          groups: [{ ids: ['GHSA-w3gc-668g-rf8f'], max_severity: '8.1' }],
          vulnerabilities: [
            {
              id: 'GHSA-w3gc-668g-rf8f',
              summary: 'Command injection on Windows',
              affected: [{ ranges: [{ events: [{ introduced: '7.0.0' }, { fixed: '7.1.1' }] }] }],
            },
          ],
        },
        {
          package: { name: 'glob', version: '10.5.0' },
          groups: [{ ids: ['GHSA-3g3m-2fjr-6pw4'], max_severity: '6.3' }],
          vulnerabilities: [
            {
              id: 'GHSA-3g3m-2fjr-6pw4',
              affected: [{ ranges: [{ events: [{ fixed: '13.0.7' }, { fixed: '14.0.2' }] }] }],
            },
          ],
        },
        {
          package: { name: 'sans-correctif', version: '1.0.0' },
          groups: [{ ids: ['GHSA-xxxx'], max_severity: '9.8' }],
          vulnerabilities: [{ id: 'GHSA-xxxx', affected: [] }],
        },
      ],
    },
  ],
}

void test('each flaw: package, id, score, the versions that fix it, the worst first', () => {
  const all = flaws(report)
  assert.deepEqual(
    all.map((flaw) => [flaw.paquet, flaw.score, flaw.corrige]),
    [
      ['sans-correctif@1.0.0', 9.8, []],
      ['cross-spawn@7.1.0', 8.1, ['7.1.1']],
      ['glob@10.5.0', 6.3, ['13.0.7', '14.0.2']],
    ],
  )
})

void test('HIGH and CRITICAL with a fix block; MEDIUM and the unfixable go to the report', () => {
  assert.deepEqual(
    blocking(flaws(report)).map((flaw) => flaw.paquet),
    ['cross-spawn@7.1.0'],
  )
})

void test('the ratchet: only the flaws main did not have', () => {
  const now = flaws(report)
  assert.deepEqual(added(now, now), [])
  const before = now.filter((flaw) => flaw.paquet !== 'cross-spawn@7.1.0')
  assert.deepEqual(
    added(now, before).map((flaw) => flaw.id),
    ['GHSA-w3gc-668g-rf8f'],
  )
})

void test('a report with missing parts: no results, no groups, no ranges, no summary', () => {
  assert.deepEqual(flaws({}), [])
  assert.deepEqual(
    flaws({
      results: [
        {
          packages: [
            {
              package: { name: 'p', version: '1' },
              vulnerabilities: [{ id: 'X', affected: [{}] }],
            },
          ],
        },
        {},
      ],
    }),
    [{ paquet: 'p@1', id: 'X', score: 0, corrige: [], resume: '' }],
  )
})
