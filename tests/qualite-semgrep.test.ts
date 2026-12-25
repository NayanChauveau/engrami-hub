// Semgrep: security rules, blocking on ERROR (scripts/qualite/semgrep.mjs).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findings, targets } from '../scripts/qualite/semgrep.mjs'

void test('the branch’s code files under the roots, deleted ones left out', () => {
  assert.deepEqual(
    targets(
      [
        'src/a.ts',
        'src/a.ts',
        'mobile/src/b.tsx',
        'docs/c.md',
        'tests/d.test.ts',
        'scripts/e.mjs',
        'src/gone.ts',
      ],
      (path) => path !== 'src/gone.ts',
    ),
    ['mobile/src/b.tsx', 'scripts/e.mjs', 'src/a.ts'],
  )
})

void test('the findings, ERROR first, the rule’s short name', () => {
  const found = findings({
    results: [
      {
        check_id: 'x.y.info-rule',
        path: 'a.ts',
        start: { line: 1 },
        extra: { severity: 'WARNING', message: 'w\nmore' },
      },
      {
        check_id: 'javascript.node-crypto.security.gcm-no-tag-length.gcm-no-tag-length',
        path: 'b.ts',
        start: { line: 40 },
        extra: { severity: 'ERROR', message: 'GCM' },
      },
    ],
  })
  assert.deepEqual(
    found.map((finding) => [finding.regle, finding.gravite, finding.message]),
    [
      ['gcm-no-tag-length', 'ERROR', 'GCM'],
      ['info-rule', 'WARNING', 'w'],
    ],
  )
})
