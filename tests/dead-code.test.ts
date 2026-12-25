// The dead-code ratchet (scripts/dead-code.mjs): the stock frozen in dead-code.json only goes down.
// The last tests run knip itself on a small project: a new dead export is refused.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { check, enabled, findingsOf, lowered, problems } from '../scripts/dead-code.mjs'

const listed = {
  exports: ['mobile/src/a.ts › old', 'src/b.ts › old'],
  files: ['src/c.ts'],
}

void test('knip’s report becomes sorted keys, « file › name » like the rules map', () => {
  const report = {
    issues: [
      {
        file: 'src/b.ts',
        exports: [{ name: 'zeta' }, { name: 'alpha' }],
        types: [],
        duplicates: [[{ name: 'ONE' }, { name: 'UN' }]],
        enumMembers: [{ namespace: 'Color', name: 'Red' }],
      },
      { file: 'src/c.ts', files: [{ name: 'src/c.ts' }] },
      { file: 'package.json', dependencies: [{ name: 'left-pad', line: 3 }] },
    ],
  }
  assert.deepEqual(findingsOf(report), {
    dependencies: ['package.json › left-pad'],
    duplicates: ['src/b.ts › ONE|UN'],
    enumMembers: ['src/b.ts › Color.Red'],
    exports: ['src/b.ts › alpha', 'src/b.ts › zeta'],
    files: ['src/c.ts'],
  })
})

void test('nothing new gets in: a dead export missing from the list is refused', () => {
  const found = { ...listed, exports: [...listed.exports, 'src/b.ts › fresh'] }
  assert.deepEqual(problems(listed, found), { added: ['exports: src/b.ts › fresh'], gone: [] })
})

void test('the stock only goes down: what is no longer dead must leave the list', () => {
  const found = { exports: ['src/b.ts › old'], files: ['src/c.ts'] }
  assert.deepEqual(problems(listed, found), {
    added: [],
    gone: ['exports: mobile/src/a.ts › old'],
  })
  // --ecrire: the list follows, and never takes anything new.
  const withNew = { ...found, types: ['src/d.ts › New'] }
  assert.deepEqual(lowered(listed, withNew), { exports: ['src/b.ts › old'], files: ['src/c.ts'] })
})

void test('one workspace (`--espace mobile`) looks only at its own folder', () => {
  const found = { exports: ['src/b.ts › fresh'] }
  assert.deepEqual(problems(listed, found, 'mobile'), {
    added: [],
    gone: ['exports: mobile/src/a.ts › old'],
  })
})

const project = mkdtempSync(join(tmpdir(), 'dead-code-'))
after(() => {
  rmSync(project, { recursive: true, force: true })
})
const write = (file: string, text: string) => {
  writeFileSync(join(project, file), text)
}
write('package.json', JSON.stringify({ name: 'fixture', type: 'module', private: true }))
write('knip.json', JSON.stringify({ entry: ['index.ts'], project: ['*.ts'] }))
write('index.ts', "import { alive } from './lib'\nconsole.log(alive)\n")

void test('without dead-code.json the check is off: the starter’s default for every site', () => {
  write('lib.ts', 'export const alive = 1\nexport const dead = 2\n')
  assert.equal(enabled(project), false)
  assert.deepEqual(check({ root: project }), {
    ok: true,
    lines: ['Code mort : pas de dead-code.json, vérification éteinte.'],
  })
})

void test('with knip: the frozen stock passes, a new dead export is refused', () => {
  write('lib.ts', 'export const alive = 1\nexport const dead = 2\n')
  write('dead-code.json', JSON.stringify({ exports: ['lib.ts › dead'] }))
  assert.equal(check({ root: project }).ok, true)

  write('lib.ts', 'export const alive = 1\nexport const dead = 2\nexport const fresh = 3\n')
  const refused = check({ root: project })
  assert.equal(refused.ok, false)
  assert.match(refused.lines.join('\n'), /nouveau code mort : exports: lib\.ts › fresh/)

  // Deleting the dead export: the list must follow (--ecrire), the stock went down.
  write('lib.ts', 'export const alive = 1\n')
  const gone = check({ root: project })
  assert.equal(gone.ok, false)
  assert.match(gone.lines.join('\n'), /exports: lib\.ts › dead n'est plus mort/)
  assert.deepEqual(JSON.parse(readFileSync(join(project, 'dead-code.json'), 'utf8')), {
    exports: ['lib.ts › dead'],
  })
})

void test('a site’s knip.site.ts adds to the starter’s entry points, never replaces them', async () => {
  const { withSite } = await import('../knip.config')
  const starter = { entry: ['src/a.ts'], ignore: ['gen.ts'], payload: { config: [] } }
  // No knip.site.ts: the starter's settings, as they are.
  assert.deepEqual(withSite(starter), starter)
  assert.deepEqual(
    withSite(starter, {
      entry: ['src/b.ts'],
      ignoreBinaries: ['e2e'],
      storybook: { config: ['s.ts'] },
    }),
    {
      entry: ['src/a.ts', 'src/b.ts'],
      ignore: ['gen.ts'],
      ignoreBinaries: ['e2e'],
      payload: { config: [] },
      storybook: { config: ['s.ts'] },
    },
  )
})
