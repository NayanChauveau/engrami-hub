// The comparison of the design system's stories with the boards of the canvas
// (scripts/design-system/comparer.mjs): its pure parts, without a browser. The boards are the
// site's (its module's planches()); here, a small catalogue.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { PNG } from 'pngjs'
import {
  IOS_BANDS,
  boardNames,
  boardStart,
  catalogueOf,
  cellsOf,
  difference,
  facesReady,
  generatedBoard,
  iconMismatches,
  iosFigures,
  parseComparerArgs,
  phoneCaptures,
  serve,
  sheet,
  storyIdFinder,
} from '../scripts/design-system/comparer.mjs'

const catalogue = catalogueOf({
  boards: {
    'DS-Button': [{ id: 'primaire', row: 'Primaire', column: 'Repos' }],
    'DS-Link': [{ id: 'repos' }, { id: 'focus' }],
    'DS-Notice': [{ id: 'info' }],
  },
  masters: {
    'DS-C-Delete': {
      width: 342,
      cells: [{ id: 'blocked', attributes: { state: 'blocked', reasons: 'sale,payout' } }],
    },
  },
  appOnly: ['DS-Notice'],
})

void test('a master component is drawn on a generated board, each state in its cell', () => {
  const look = { stylesheet: '../actuel/ds/ds.css', rootClass: 'vs-root' }
  const board = generatedBoard(catalogue, 'DS-C-Delete', look) ?? ''
  assert.match(board, /data-etat="blocked"/)
  assert.match(board, /<dc-import name="DS-C-Delete" state="blocked" reasons="sale,payout">/)
  assert.match(board, /<link rel="stylesheet" href="\.\.\/actuel\/ds\/ds\.css">/)
  assert.match(board, /class="vs-root"/)
  assert.equal(generatedBoard(catalogue, 'DS-Button', look), null)
  assert.ok(catalogue.appOnly.has('DS-Notice'))
})

void test('the same icons, whatever their order, pass', () => {
  assert.deepEqual(
    iconMismatches(
      [
        [16, 16],
        [24, 24],
      ],
      [
        [24.2, 23.9],
        [16, 16],
      ],
    ),
    [],
  )
})

void test('an icon squashed by a flex line is caught', () => {
  assert.deepEqual(iconMismatches([[16, 16]], [[8.98, 16]]), ['icône 9 × 16 au lieu de 16 × 16'])
})

void test('an icon missing on one side is caught', () => {
  assert.deepEqual(iconMismatches([[16, 16]], []), ["1 icônes sur la planche, 0 dans l'histoire"])
})

/** A white image of `w × h` points at `scale`, with ink where `inked(x, y)` (in points). */
function image(w: number, h: number, scale: number, inked: (x: number, y: number) => boolean) {
  const png = new PNG({ width: w * scale, height: h * scale })
  for (let y = 0; y < png.height; y++)
    for (let x = 0; x < png.width; x++) {
      const i = (y * png.width + x) * 4
      const ink = inked(Math.floor(x / scale), Math.floor(y / scale))
      png.data[i] = png.data[i + 1] = png.data[i + 2] = ink ? 17 : 255
      png.data[i + 3] = 255
    }
  return PNG.sync.write(png)
}
const label = (x: number, y: number) => x >= 10 && x < 110 && y >= 10 && y < 30

void test('the same content, at the board’s ×2 and the phone’s ×3: ×1.00, nothing to look at', () => {
  const figures = iosFigures(image(120, 40, 2, label), image(120, 40, 3, label))
  assert.equal(figures.encre, 1)
  assert.equal(figures.hauteur, 1)
  assert.equal(figures.aRegarder, false)
})

void test('ink missing inside the iOS cell (a word, a dot): fewer points of ink, to look at', () => {
  const holed = (x: number, y: number) => label(x, y) && !(x >= 40 && x < 80)
  const figures = iosFigures(image(120, 40, 2, label), image(120, 40, 3, holed))
  assert.ok(figures.encre < IOS_BANDS.encre[0], String(figures.encre))
  assert.equal(figures.aRegarder, true)
})

void test('an iOS cell taller than the board’s (a line more): to look at', () => {
  const twoLines = (x: number, y: number) =>
    label(x, y) || (x >= 10 && x < 110 && y >= 34 && y < 54)
  const figures = iosFigures(image(120, 40, 2, label), image(120, 60, 3, twoLines))
  assert.ok(figures.hauteur > IOS_BANDS.hauteur[1], String(figures.hauteur))
  assert.equal(figures.aRegarder, true)
})

void test('the first board by default, several when named, all of them with --toutes', () => {
  assert.deepEqual(parseComparerArgs([], catalogue).boards, ['DS-Button'])
  assert.deepEqual(parseComparerArgs(['DS-Link', 'DS-Notice'], catalogue).boards, [
    'DS-Link',
    'DS-Notice',
  ])
  assert.deepEqual(parseComparerArgs(['--toutes'], catalogue).boards, boardNames(catalogue))
  assert.deepEqual(boardNames(catalogue), ['DS-Button', 'DS-Link', 'DS-Notice', 'DS-C-Delete'])
})

void test('--sortie and --cases go with one board only; an unknown board is said at once', () => {
  assert.deepEqual(parseComparerArgs(['DS-Link', '--cases', 'repos,focus'], catalogue), {
    boards: ['DS-Link'],
    only: ['repos', 'focus'],
    output: undefined,
  })
  assert.equal(parseComparerArgs(['DS-Link', '--sortie', 'a.png'], catalogue).output, 'a.png')
  assert.throws(
    () => parseComparerArgs(['DS-Link', 'DS-Notice', '--sortie', 'a.png'], catalogue),
    /une seule planche/,
  )
  assert.throws(
    () => parseComparerArgs(['--toutes', '--cases', 'repos'], catalogue),
    /une seule planche/,
  )
  assert.throws(
    () => parseComparerArgs(['DS-Inconnue'], catalogue),
    /Planche inconnue : DS-Inconnue/,
  )
})

// Friction du 6 décembre 2026 : `--toutes` semblait bloqué après DS-Button. Il ne
// l'était pas, mais rien ne s'écrivait pendant qu'une planche tournait (son titre venait après
// elle). Each board says it starts, its rank and the total.
void test('several boards: each says it starts, n of N; one board says nothing more', () => {
  assert.equal(boardStart('DS-Choice', 1, 22), '▸ planche 2 sur 22 : DS-Choice')
  assert.equal(boardStart('DS-Button', 0, 1), null)
})

// The cause of the slowness (6 décembre 2026, 15 s per capture on every board): the site's
// globals.css declares each face a second time with paths Storybook does not serve (404). Those
// end in « error », document.fonts.load() rejects, check() never says yes, and settle() waited its
// whole 15 s for each capture. A face is ready once one of its declarations has loaded.
void test('a face is ready once one declaration loaded, whatever the unservable ones', () => {
  const faces = ['400 15px "Inter Tight"', 'italic 400 28px "Instrument Serif"']
  const declared = (status: string, family = 'Inter Tight', style = 'normal', weight = '400') => ({
    family,
    style,
    weight,
    status,
  })
  // As seen in a story: the unservable copy in error, the served one loaded.
  const seen = [
    declared('error'),
    declared('loaded'),
    declared('error', 'Instrument Serif', 'italic'),
    declared('loaded', 'Instrument Serif', 'italic'),
  ]
  assert.equal(facesReady(faces, seen), true)
  // The serif still loading: wait.
  assert.equal(
    facesReady(faces, [declared('loaded'), declared('loading', 'Instrument Serif', 'italic')]),
    false,
  )
  // Another weight loaded is not this one.
  assert.equal(facesReady(['600 15px "Inter Tight"'], [declared('loaded')]), false)
})

/** A plain image of `w × h` pixels, one colour. */
const plain = (w: number, h: number, grey: number) => {
  const png = new PNG({ width: w, height: h })
  png.data.fill(grey)
  for (let i = 3; i < png.data.length; i += 4) png.data[i] = 255
  return PNG.sync.write(png)
}

void test('two captures compared on the larger size: the share of pixels that differ', () => {
  const same = difference(plain(10, 10, 255), plain(10, 10, 255))
  assert.equal(same.ratio, 0)
  assert.equal(same.sameSize, true)
  const other = difference(plain(10, 10, 255), plain(10, 10, 0))
  assert.equal(other.ratio, 1)
  // A taller story: padded with white, the extra rows differ only where it has ink.
  const taller = difference(plain(10, 10, 255), plain(10, 20, 255))
  assert.equal(taller.sameSize, false)
  assert.equal(taller.ratio, 0)
  assert.ok(PNG.sync.read(taller.image).height === 20)
})

void test('a cell’s story: the board and the export name, the dashes Storybook drops matched', () => {
  const folder = mkdtempSync(join(tmpdir(), 'storybook-'))
  try {
    writeFileSync(
      join(folder, 'index.json'),
      JSON.stringify({ entries: { 'ds-button--primaire': {}, 'ds-link--4455': {} } }),
    )
    const idOf = storyIdFinder(folder)
    assert.equal(idOf('DS-Button', 'primaire'), 'ds-button--primaire')
    assert.equal(idOf('DS-Link', '44-55'), 'ds-link--4455')
    // Unknown: the id it would have, so the page says it is missing.
    assert.equal(idOf('DS-Notice', 'info'), 'ds-notice--info')
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

void test('the phone’s captures of a board, when the site has some', () => {
  const folder = mkdtempSync(join(process.cwd(), 'node_modules/.cache/captures-'))
  try {
    mkdirSync(join(folder, 'DS-Link'))
    writeFileSync(join(folder, 'DS-Link', 'repos.png'), plain(2, 2, 0))
    const relative = folder.slice(process.cwd().length + 1)
    assert.ok(phoneCaptures(relative, 'DS-Link')('repos'))
    assert.equal(phoneCaptures(relative, 'DS-Link')('focus'), null)
    assert.equal(phoneCaptures(undefined, 'DS-Link')('repos'), null)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

void test('the cells asked for, all by default; an unknown board is said', () => {
  assert.deepEqual(
    cellsOf(catalogue, 'DS-Link', undefined).map((cell) => cell.id),
    ['repos', 'focus'],
  )
  assert.deepEqual(
    cellsOf(catalogue, 'DS-Link', ['focus']).map((cell) => cell.id),
    ['focus'],
  )
  assert.throws(() => cellsOf(catalogue, 'DS-Inconnue', undefined), /Planche inconnue/)
})

void test('the sheet: a line per cell, out of tolerance in red, the iOS column when there is one', () => {
  const png = plain(2, 2, 0)
  const rows = [
    { id: 'repos', planche: png, story: png, diff: png, ratio: 0.01, sameSize: true },
    { id: 'focus', planche: png, story: png, diff: png, ratio: 0.2, sameSize: false },
    { id: 'app', planche: png, story: null, diff: null, ratio: null, sameSize: true },
  ]
  const html = sheet('DS-Link', rows, 0.03)
  assert.match(html, /<td class="ok">1\.0 %<\/td>/)
  assert.match(html, /<td class="ko">20\.0 % · taille<\/td>/)
  assert.match(html, /app seulement/)
  assert.doesNotMatch(html, /iOS/)
  const withPhone = sheet(
    'DS-Link',
    [{ ...rows[0], ios: png, iosFigures: { encre: 1, hauteur: 1.2, aRegarder: true } }],
    0.03,
  )
  assert.match(withPhone, /hauteur ×1\.20 · à regarder/)
})

void test('the server: the design folder and Storybook, the generated boards, nothing outside', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'design-'))
  writeFileSync(join(folder, 'a.css'), 'body {}')
  const look = { rootClass: 'vs-root' }
  const { server, port } = await serve({ design: folder }, (name: string) =>
    generatedBoard(catalogue, name, look),
  )
  try {
    const get = (path: string) => fetch(`http://127.0.0.1:${String(port)}${path}`)
    const css = await get('/design/a.css')
    assert.equal(css.status, 200)
    assert.equal(css.headers.get('content-type'), 'text/css')
    assert.match(await (await get('/design/etats/DS-C-Delete.dc.html')).text(), /data-etat/)
    assert.equal((await get('/design/etats/DS-Button.dc.html')).status, 404)
    assert.equal((await get('/design/absent.css')).status, 404)
    assert.equal((await get('/design/..%2F..%2Fetc%2Fpasswd')).status, 404)
    assert.equal((await get('/autre/a.css')).status, 404)
  } finally {
    server.close()
    rmSync(folder, { recursive: true, force: true })
  }
})
