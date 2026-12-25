// The design system's tools are a site's choice (site.config.json, `designSystem`): a site without
// it runs none of them, and its suite is as it was (scripts/design-system/reglages.mjs).
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { parseSite } from '../src/core/site'
import { readSettings, settingsOf, staticTools } from '../scripts/design-system/reglages.mjs'

/** The settings with their defaults, for a site that has some. */
const settled = (raw: Parameters<typeof settingsOf>[0]) => {
  const settings = settingsOf(raw)
  assert.ok(settings)
  return settings
}

const kitConfig = JSON.parse(readFileSync('site.config.json', 'utf8')) as Record<string, unknown>
const designSystem = {
  module: 'src/site/design-system/outils.mjs',
  components: { site: 'src/site/ui', app: 'mobile/src/components', contract: 'packages/ui.ts' },
  classes: { prefix: 'vs-', stylesheet: 'src/styles/design-system.css' },
  boards: { foundations: ['Couleurs'], aliases: { Amounts: 'Montants' } },
  guard: { alsoWrite: { cwd: 'mobile', command: ['node', 'scripts/x.mjs', '--ecrire'] } },
  handValues: { skippedStyles: ['src/styles/tokens.css'] },
  compare: { storybook: 'src/site/storybook', faces: ['italic 400 28px "Serif"'] },
}

void test('without designSystem, as the kit and its sites so far: no tool, no stage', () => {
  const root = mkdtempSync(join(tmpdir(), 'ds-sans-'))
  try {
    const { designSystem: _mine, ...without } = kitConfig
    writeFileSync(join(root, 'site.config.json'), JSON.stringify(without))
    writeFileSync(join(root, 'design-system-garde.json'), '{}')
    assert.equal(readSettings(root), null)
    assert.deepEqual(staticTools(root), [])
    // Nor without a configuration at all.
    assert.equal(readSettings(join(root, 'absent')), null)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

void test('the settings: the kit’s defaults under what the site writes', () => {
  const settings = settled(designSystem)
  assert.deepEqual(settings.boards, {
    prefix: 'DS-',
    extension: '.dc.html',
    foundations: ['Couleurs'],
    aliases: { Amounts: 'Montants' },
  })
  assert.equal(settings.guard.ratchet, 'design-system-garde.json')
  assert.equal(settings.handValues.baseline, 'tests/fixtures/ds-hand-values.json')
  assert.deepEqual(settings.handValues.styles, ['src/styles'])
  assert.equal(settings.compare?.tolerance, 0.03)
  assert.equal(settingsOf(undefined), null)
})

void test('the schema takes the settings, and refuses a path out of the repository', () => {
  assert.doesNotThrow(() => parseSite({ ...kitConfig, designSystem }))
  assert.throws(() =>
    parseSite({
      ...kitConfig,
      designSystem: { ...designSystem, guard: { ratchet: '../elsewhere.json' } },
    }),
  )
  assert.throws(() => parseSite({ ...kitConfig, designSystem: { ...designSystem, extra: true } }))
})

void test('each tool joins the static group once its ratchet is written', () => {
  const root = mkdtempSync(join(tmpdir(), 'ds-reglages-'))
  try {
    writeFileSync(join(root, 'site.config.json'), JSON.stringify({ designSystem }))
    assert.deepEqual(staticTools(root), [])
    writeFileSync(join(root, 'design-system-garde.json'), '{}')
    assert.deepEqual(
      staticTools(root).map((tool) => tool.commande),
      [['scripts/design-system/garde.mjs']],
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
