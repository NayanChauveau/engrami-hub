// The catalogue of the checks (scripts/qualite/controles.mjs): one definition of each quality tool,
// read by pnpm audits (the whole repository) and by a site's pre-lot (what its branch adds).
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { test } from 'node:test'
import { steps, TOOL_FILES } from '../scripts/qualite/audits.mjs'
import { CONTROLES, branchChecks, inScope, script } from '../scripts/qualite/controles.mjs'

void test('each check of the catalogue has its script, a unique id and a name for a scope', () => {
  const ids = CONTROLES.map((controle) => controle.id)
  assert.equal(new Set(ids).size, ids.length)
  for (const controle of CONTROLES) {
    assert.ok(existsSync(script(controle.id)), `${script(controle.id)} exists`)
    assert.ok(controle.nom.depot ?? controle.nom.branche, `${controle.id} has a name`)
  }
})

void test('pnpm audits runs the catalogue’s tools on the whole repository, in its order', () => {
  const audited = steps({ measures: '/m', url: 'http://localhost:3000' }).map((step) => step.outil)
  const depot = inScope('depot').map((controle) => controle.id)
  assert.deepEqual(audited.slice(0, depot.length), depot)
  // ZAP needs a production build started here: without --url, it is left out.
  assert.equal(
    steps({ measures: '/m' }).some((step) => step.outil === 'zap'),
    false,
  )
  // What each tool reads comes from the catalogue: a resumed report runs it again only then.
  for (const controle of CONTROLES)
    assert.equal(TOOL_FILES[controle.id], controle.entrees, `${controle.id}: its files`)
})

void test('the branch’s checks: the same tools, only on what the branch adds', () => {
  const checks = branchChecks()
  assert.deepEqual(
    checks.map((check) => check.file),
    [
      'scripts/qualite/secrets.mjs',
      'scripts/qualite/dependances.mjs',
      'scripts/qualite/semgrep.mjs',
      'scripts/qualite/migrations.mjs',
      'scripts/qualite/copies.mjs',
      'scripts/qualite/complexite.mjs',
    ],
  )
  for (const check of checks) {
    assert.deepEqual(check.command.slice(0, 4), ['node', check.file, '--depuis', 'main'])
    // Complexity and jscpd leave the kit's files to the kit's own ratchet.
    assert.equal(
      check.command.includes('--kit'),
      /copies|complexite/.test(check.file),
      `${check.file}: --kit`,
    )
  }
  // A tool of both scopes has both names: the report and the pre-lot say the same tool.
  for (const controle of inScope('branche')) assert.ok(controle.nom.depot, controle.id)
})
