// The functions too complex to read, a ratchet against main (scripts/qualite/complexite.mjs).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { functions, renamedFrom, worse } from '../scripts/qualite/complexite.mjs'

const results = [
  {
    filePath: '/r/src/a.ts',
    messages: [
      {
        ruleId: 'complexity',
        line: 3,
        message: "Function 'decide' has a complexity of 22. Maximum allowed is 15.",
      },
      {
        ruleId: 'complexity',
        line: 9,
        message: 'Arrow function has a complexity of 17. Maximum allowed is 15.',
      },
      {
        ruleId: 'max-depth',
        line: 12,
        message: 'Blocks are nested too deeply (5). Maximum allowed is 4.',
      },
      { ruleId: 'no-console', line: 1, message: 'Unexpected console statement.' },
    ],
  },
]

void test('each function above a limit: file, line, rule, name, value, the worst first', () => {
  assert.deepEqual(
    functions(results, '/r').map((f) => [f.fichier, f.ligne, f.regle, f.nom, f.valeur]),
    [
      ['src/a.ts', 3, 'complexity', "Function 'decide'", 22],
      ['src/a.ts', 9, 'complexity', 'Arrow function', 17],
      ['src/a.ts', 12, 'max-depth', 'imbrication', 5],
    ],
  )
})

void test('the ratchet: a new function above the limit, or one that grew, never yesterday’s', () => {
  const now = functions(results, '/r')
  assert.deepEqual(worse(now, now), [], 'unchanged')
  const before = now.map((f) =>
    f.nom === "Function 'decide'" ? { ...f, valeur: 20, ligne: 1 } : f,
  )
  assert.deepEqual(
    worse(now, before).map((f) => [f.nom, f.valeur, f.avant]),
    [["Function 'decide'", 22, 20]],
  )
  // Moved lines only: the same function, the same value, not reported.
  assert.deepEqual(
    worse(
      now,
      now.map((f) => ({ ...f, ligne: f.ligne + 40 })),
    ),
    [],
  )
  const withoutArrow = now.filter((f) => f.nom !== 'Arrow function')
  assert.deepEqual(
    worse(now, withoutArrow).map((f) => [f.nom, f.avant]),
    [['Arrow function', null]],
  )
})

void test('a file that only moved is compared with itself where it was (git diff -M)', () => {
  const moved = renamedFrom(
    [
      'R097\tsrc/modules/shop/ui/Basket.tsx\tsrc/modules/shop/site/Basket.tsx',
      'R100\tsrc/a.ts\tsrc/b.ts',
      'M\tsrc/c.ts',
      '',
    ].join('\n'),
  )
  assert.equal(moved.get('src/modules/shop/site/Basket.tsx'), 'src/modules/shop/ui/Basket.tsx')
  assert.equal(moved.get('src/b.ts'), 'src/a.ts')
  assert.equal(moved.get('src/c.ts'), undefined)
})
