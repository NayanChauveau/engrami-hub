// The design system's guard (scripts/design-system/garde.mjs): each component has its board, its
// stories and its contract; no board without a component; on the site, no class of the design
// system outside its stylesheet and no tag styled outside the components. A ratchet that only goes
// down. Its folders and names are the site's settings (site.config.json, `designSystem`).
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { checkInProgress, compare, extended, measure } from '../scripts/design-system/garde.mjs'
import { settingsOf } from '../scripts/design-system/reglages.mjs'

/** The settings with their defaults, for a site that has some. */
const settled = (raw: Parameters<typeof settingsOf>[0]) => {
  const settings = settingsOf(raw)
  assert.ok(settings)
  return settings
}

let root = ''
/** A site with an app, a contract and a canvas, as a site's settings would say it. */
const settings = settled({
  components: {
    site: 'src/site/ui',
    app: 'mobile/src/components',
    contract: 'packages/shared/src/ui/contrat.ts',
  },
  classes: { prefix: 'vs-', stylesheet: 'src/styles/design-system.css' },
  boards: {
    foundations: ['Couleurs', 'Dimensions', 'Espacements', 'Etats', 'Typographie'],
    aliases: { Amounts: 'Montants', SiteHeader: 'SiteChrome', SiteFooter: 'SiteChrome' },
  },
})
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'garde-ds-'))
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})
const write = (path: string, content = '') => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), content)
}

/** A small site: its kit, its components on both sides, its canvas. */
function site() {
  write('.starter.json', JSON.stringify({ pieces: ['core'] }))
  write(
    'starter.json',
    JSON.stringify({
      pieces: { core: { files: ['src/components/**'] } },
      perSite: ['src/site/**', 'src/styles/**', 'mobile/**'],
    }),
  )
  write('packages/shared/src/ui/contrat.ts', 'export interface ButtonContract { label: string }\n')
  write('src/site/ui/Button.tsx')
  write('src/site/ui/Button.stories.tsx', "import { Button } from './Button'\n")
  write('src/site/ui/SiteHeader.tsx')
  write('src/site/ui/SiteChrome.stories.tsx', "import { SiteHeader } from './SiteHeader'\n")
  write('src/site/ui/Notice.tsx')
  write('mobile/src/components/Button.tsx')
  write('mobile/src/components/Button.stories.tsx', "import { Button } from './Button'\n")
  write('mobile/src/components/Amounts.tsx')
  write('mobile/src/components/Amounts.stories.tsx', "import { Amounts } from './Amounts'\n")
  write('mobile/src/components/ArtworkForm.tsx')
  for (const board of ['DS-Button', 'DS-Montants', 'DS-SiteChrome', 'DS-Couleurs', 'DS-Orpheline'])
    write(`cadrage/design/actuel/${board}.dc.html`)
  write('src/styles/design-system.css', '.vs-button { color: red }\n')
  write('src/styles/page.css', '.vs-x { color: red }\n.vs-y .vs-z { color: blue }\n')
  write(
    'src/site/home/Home.tsx',
    'export const H = () => <><button className="b">x</button><div className="vs-card big" /><input style={{}} /><a className="lien" /></>\n',
  )
  // The kit's own files are the kit's business, never judged here.
  write('src/components/ui/kit.tsx', 'export const K = () => <button className="x" />\n')
}

void test('every component with its board, stories and contract; no board without a component', () => {
  site()
  const found = measure({ root, settings, canvas: join(root, 'cadrage/design/actuel') })
  assert.equal(found.planchesVues, true)
  assert.deepEqual(found.planchesManquantes, ['Notice'])
  assert.deepEqual(found.histoiresManquantes, ['site:Notice'])
  assert.deepEqual(found.contratsManquants, ['Amounts', 'Notice', 'SiteHeader'])
  // A screen's block in the components' folder is not a component of the design system.
  assert.deepEqual(found.horsDesignSystem, ['mobile/src/components/ArtworkForm.tsx'])
  // DS-Montants is Amounts', DS-SiteChrome SiteHeader's, DS-Couleurs a foundation.
  assert.deepEqual(found.planchesOrphelines, ['DS-Orpheline'])
})

void test('on the site, .vs- classes and styled tags outside the components, counted per file', () => {
  site()
  const found = measure({ root, settings, canvas: join(root, 'cadrage/design/actuel') })
  assert.deepEqual(found.classesVsHorsDs, { 'src/styles/page.css': 3 })
  assert.deepEqual(found.classesVsEmployees, { 'src/site/home/Home.tsx': 1 })
  assert.deepEqual(found.balisesStylees, { 'src/site/home/Home.tsx': 2 })
})

void test("a site's own file under a kit's pattern is judged, with or without the kit's clone", () => {
  site()
  // Under the core's pattern, but not in the kit: the site's own (CodeSignIn.tsx, 5 décembre 2026).
  write('src/components/own/SignIn.tsx', 'export const S = () => <form className="vs-form" />\n')
  const canvas = join(root, 'cadrage/design/actuel')
  const kitFiles = new Set(['src/components/ui/kit.tsx'])
  const seen = measure({ root, settings, canvas, kitFiles })
  assert.equal(seen.kitVu, true)
  assert.deepEqual(seen.propresSousLeKit, ['src/components/own/SignIn.tsx'])
  assert.deepEqual(seen.classesVsEmployees, {
    'src/components/own/SignIn.tsx': 1,
    'src/site/home/Home.tsx': 1,
  })
  // Without the kit's clone (CI), the ratchet's list stands in for it: the same answer.
  const blind = measure({ root, settings, canvas, base: seen })
  assert.equal(blind.kitVu, false)
  assert.deepEqual(blind.classesVsEmployees, seen.classesVsEmployees)
  assert.deepEqual(compare(seen, blind), { nouveaux: [], aAbaisser: [] })
  // A new own file under the kit's pattern: the ratchet's list must be written again.
  write('src/components/own/Other.tsx')
  assert.deepEqual(compare(seen, measure({ root, settings, canvas, kitFiles })).aAbaisser, [
    'fichier du site sous un motif du kit, à noter : src/components/own/Other.tsx',
  ])
})

void test('without the canvas (CI), the boards are not judged, and it says so', () => {
  site()
  const found = measure({ root, settings, canvas: join(root, 'absent') })
  assert.equal(found.planchesVues, false)
  assert.deepEqual(found.planchesManquantes, [])
  assert.deepEqual(found.planchesOrphelines, [])
})

void test('without the canvas, a component known by its board alone stays a component (CI)', () => {
  site()
  // Amounts has its board but no story: the canvas makes it a component, not a screen's block.
  rmSync(join(root, 'mobile/src/components/Amounts.stories.tsx'))
  const withCanvas = measure({ root, settings, canvas: join(root, 'cadrage/design/actuel') })
  assert.deepEqual(withCanvas.horsDesignSystem, ['mobile/src/components/ArtworkForm.tsx'])
  // Without it, the ratchet stands in for the canvas: same answer, so CI agrees with the Mac.
  const blind = measure({ root, settings, canvas: join(root, 'absent'), base: withCanvas })
  assert.deepEqual(blind.horsDesignSystem, withCanvas.horsDesignSystem)
  assert.deepEqual(blind.histoiresManquantes, withCanvas.histoiresManquantes)
  assert.deepEqual(compare(withCanvas, blind), { nouveaux: [], aAbaisser: [] })
  // A new file with neither story nor board still fails without the canvas (missing story).
  write('mobile/src/components/NewBlock.tsx')
  const added = measure({ root, settings, canvas: join(root, 'absent'), base: withCanvas })
  assert.deepEqual(compare(withCanvas, added).nouveaux, [
    'histoire Storybook manquante : app:NewBlock',
    'contrat manquant : NewBlock',
  ])
})

void test('a file moved with its count follows its entry: to note, never a fault', () => {
  // LabelPage.tsx moved from documents/ to ui/ (lot 12, 5 décembre 2026), its 4 classes kept.
  const base = {
    planchesVues: true,
    planchesManquantes: [],
    histoiresManquantes: [],
    contratsManquants: [],
    horsDesignSystem: [],
    planchesOrphelines: [],
    classesVsHorsDs: {},
    classesVsEmployees: { 'src/documents/LabelPage.tsx': 5, 'src/other/Kept.tsx': 2 },
    balisesStylees: {},
  }
  const moved = {
    ...base,
    classesVsEmployees: { 'src/ui/LabelPage.tsx': 4, 'src/other/Kept.tsx': 2 },
  }
  const gone = (path: string) => path !== 'src/documents/LabelPage.tsx'
  assert.deepEqual(compare(base, moved, gone), {
    nouveaux: [],
    aAbaisser: [
      'classes du design system employées hors des composants, fichier déplacé : src/documents/LabelPage.tsx → src/ui/LabelPage.tsx (4, 5 permis)',
    ],
  })
  // More than it had: a fault, as for any file.
  const worse = {
    ...base,
    classesVsEmployees: { 'src/ui/LabelPage.tsx': 6, 'src/other/Kept.tsx': 2 },
  }
  assert.equal(compare(base, worse, gone).nouveaux.length, 1)
  // The old file still there (cleaned, not moved): the new one is new.
  assert.equal(compare(base, moved, () => true).nouveaux.length, 1)
})

void test('the ratchet: what is new fails, what got better must be lowered, never the reverse', () => {
  const base = {
    planchesVues: true,
    planchesManquantes: ['Notice'],
    histoiresManquantes: [],
    contratsManquants: ['Amounts'],
    horsDesignSystem: ['mobile/src/components/ArtworkForm.tsx'],
    planchesOrphelines: [],
    classesVsHorsDs: { 'src/styles/page.css': 3 },
    classesVsEmployees: {},
    balisesStylees: { 'src/site/home/Home.tsx': 2 },
  }
  assert.deepEqual(compare(base, base), { nouveaux: [], aAbaisser: [] })
  const worse = {
    ...base,
    contratsManquants: ['Amounts', 'Field'],
    balisesStylees: { 'src/site/home/Home.tsx': 3, 'src/site/x.tsx': 1 },
  }
  assert.deepEqual(compare(base, worse).nouveaux, [
    'contrat manquant : Field',
    'balises stylées hors des composants : src/site/home/Home.tsx (3, 2 permis)',
    'balises stylées hors des composants : src/site/x.tsx (1, 0 permis)',
  ])
  const better = {
    ...base,
    planchesManquantes: [],
    classesVsHorsDs: { 'src/styles/page.css': 1 },
  }
  assert.deepEqual(compare(base, better), {
    nouveaux: [],
    aAbaisser: [
      'planche manquante : Notice',
      'classes du design system hors de sa feuille de style : src/styles/page.css (1, 3 permis)',
    ],
  })
  // Without the canvas, the boards' lists are left as they are.
  const blind = { ...base, planchesVues: false, planchesManquantes: [], planchesOrphelines: [] }
  assert.deepEqual(compare(base, blind), { nouveaux: [], aAbaisser: [] })
})

// Friction relevée le 6 décembre 2026 : une planche ajoutée au canevas avant son composant (une
// session au travail) faisait échouer le gardien, donc le pré-lot, de toutes les autres sessions.
// Une planche se marque « en cours » pour un temps, avec la session qui la porte.
const enCours = (planche: string, jusqua = '2026-12-09') => ({
  planche,
  session: '65',
  depuis: '2026-12-06',
  jusqua,
  raison: 'composant en construction',
})

void test('a board marked in progress, within its date, blocks nobody; past it, it fails and names the session', () => {
  site()
  const canvas = join(root, 'cadrage/design/actuel')
  write('cadrage/design/actuel/DS-Notice.dc.html')
  const base = measure({ root, settings, canvas })
  // Without the list: DS-Orpheline has no component.
  assert.deepEqual(base.planchesOrphelines, ['DS-Orpheline'])
  const during = measure({
    root,
    settings,
    canvas,
    enCours: [enCours('DS-Orpheline')],
    today: '2026-12-07',
  })
  assert.deepEqual(during.planchesOrphelines, [])
  assert.deepEqual(during.enCoursExpirees, [])
  // Past its date, the board counts again, and the guard says whose it was.
  const after = measure({
    root,
    settings,
    canvas,
    enCours: [enCours('DS-Orpheline')],
    today: '2026-12-10',
  })
  assert.deepEqual(after.planchesOrphelines, ['DS-Orpheline'])
  assert.deepEqual(compare(during, after).nouveaux, [
    'planche sans composant : DS-Orpheline',
    'planche en cours expirée : DS-Orpheline (session 65, jusqu’au 2026-12-09) : finir son composant (la ligne ne se prolonge pas)',
  ])
})

void test('a component whose board is in progress is not missing its board; a line that serves no more goes', () => {
  site()
  const canvas = join(root, 'cadrage/design/actuel')
  const found = measure({
    root,
    settings,
    canvas,
    enCours: [enCours('DS-Notice'), enCours('DS-Button')],
    today: '2026-12-07',
  })
  assert.deepEqual(found.planchesManquantes, [])
  // DS-Button has its board and its component: the line has nothing left to cover.
  assert.deepEqual(compare(found, found).aAbaisser, [
    'planche en cours à retirer : DS-Button (planche et composant présents)',
  ])
  // A foundation's board (tokens, no component): nothing to wait for either (DS-Dimensions,
  // a foundation since lot 14).
  const foundation = measure({
    root,
    settings,
    canvas,
    enCours: [enCours('DS-Couleurs')],
    today: '2026-12-07',
  })
  assert.deepEqual(compare(foundation, foundation).aAbaisser, [
    'planche en cours à retirer : DS-Couleurs (planche et composant présents)',
  ])
})

// Release of 8 December 2026: DS-Section, drawn by the design system before its component (the
// order wanted: design system, mockups, code), failed « planche sans composant ». It is accepted
// in the list, for a time that only gets shorter; everything else stays strict.
void test('a board ahead of its component passes while listed; the list only gets shorter', () => {
  site()
  const canvas = join(root, 'cadrage/design/actuel')
  write('cadrage/design/actuel/DS-Section.dc.html')
  const listed = measure({
    root,
    settings,
    canvas,
    enCours: [enCours('DS-Section')],
    today: '2026-12-08',
  })
  assert.equal(listed.planchesOrphelines.includes('DS-Section'), false)
  // Strict for the rest: another board without component, not listed, still fails.
  assert.deepEqual(listed.planchesOrphelines, ['DS-Orpheline'])
  // A new line, or a line brought earlier: accepted.
  assert.deepEqual(extended([enCours('DS-Section')], []), [])
  assert.deepEqual(extended([enCours('DS-Section', '2026-12-08')], [[enCours('DS-Section')]]), [])
  // A line pushed later than main had it: refused, with the date main had.
  assert.deepEqual(extended([enCours('DS-Section', '2026-12-12')], [[enCours('DS-Section')]]), [
    'planche en cours prolongée : DS-Section jusqu’au 2026-12-12, déjà jusqu’au 2026-12-09 sur main : la liste ne fait que raccourcir, finir le composant',
  ])
  // Removed from main, then written again with a later date: refused too (one window per board).
  assert.equal(
    extended([enCours('DS-Section', '2026-12-20')], [[], [enCours('DS-Section')]]).length,
    1,
  )
  // The earliest date main ever had is the one that counts.
  assert.equal(
    extended(
      [enCours('DS-Section', '2026-12-10')],
      [[enCours('DS-Section', '2026-12-11')], [enCours('DS-Section', '2026-12-09')]],
    ).length,
    1,
  )
})

void test('a line of the list is whole, and in progress for 14 days at most', () => {
  assert.doesNotThrow(() => checkInProgress([enCours('DS-X')]))
  assert.throws(() => checkInProgress([{ ...enCours('DS-X'), session: '' }]), /session/)
  assert.throws(() => checkInProgress([enCours('DS-X', '2026-12-30')]), /14 jours au plus/)
  assert.throws(() => checkInProgress([enCours('Couleurs')]), /DS-/)
})

void test('a site without app nor contract, with its own prefix: only what it set is judged', () => {
  write('.starter.json', JSON.stringify({ pieces: ['core'] }))
  write('starter.json', JSON.stringify({ pieces: { core: { files: [] } }, perSite: ['src/**'] }))
  write('src/site/ui/Button.tsx')
  write('src/site/ui/Button.stories.tsx', "import { Button } from './Button'\n")
  write('src/styles/ds.css', '.ab-button { color: red }\n')
  write('src/styles/page.css', '.ab-x { color: red }\n.vs-y { color: blue }\n')
  write('src/site/Home.tsx', 'export const H = () => <div className="ab-card vs-card" />\n')
  write('maquettes/AB-Button.html')
  write('maquettes/AB-Seule.html')
  const own = settled({
    components: { site: 'src/site/ui' },
    classes: { prefix: 'ab-', stylesheet: 'src/styles/ds.css' },
    boards: { prefix: 'AB-', extension: '.html' },
  })
  const found = measure({ root, settings: own, canvas: join(root, 'maquettes') })
  assert.deepEqual(found.contratsManquants, [])
  assert.deepEqual(found.horsDesignSystem, [])
  assert.deepEqual(found.planchesManquantes, [])
  assert.deepEqual(found.planchesOrphelines, ['AB-Seule'])
  assert.deepEqual(found.classesVsHorsDs, { 'src/styles/page.css': 1 })
  assert.deepEqual(found.classesVsEmployees, { 'src/site/Home.tsx': 1 })
  // Without a canvas from the site's module: the boards are not judged.
  assert.equal(measure({ root, settings: own }).planchesVues, false)
  // The list of boards in progress takes the site's prefix and names its file.
  assert.throws(
    () => checkInProgress([enCours('DS-X')], { file: 'en-cours.json', prefix: 'AB-' }),
    /en-cours\.json.*AB-…/,
  )
})
