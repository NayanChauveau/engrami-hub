// `node --import tsx scripts/design-system/comparer.mjs [DS-Button …|--toutes] [--sortie image.png]
// [--cases a,b]`: each story of a board beside its cell on the board, in the mockups' canvas
// (DESIGN_SYSTEM.md, « Les outils du design system »). Local only: the site's module
// (`designSystem.module`) says where the design folder is (`design(root)`) and which boards are
// compared (`planches()`: each board's cells, its master components drawn on a generated board, its
// boards of the app only); site.config.json gives Storybook's configuration, the faces to wait for,
// the stylesheet of a generated board and the folder of the phone's captures (`designSystem.compare`).
//
// Both sides are drawn by Chromium: the board by the canvas's own renderer (its comparer.html), the
// story by the built Storybook. Each cell is cut out 6 px around its content (a focus ring stands
// 4.5 px off), compared pixel by pixel, and set in one image « planche | Storybook | écart ». Fails
// when a cell differs by more than the tolerance (`designSystem.compare.tolerance`, 3 % by default).
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import pixelmatch from 'pixelmatch'
import { PNG } from 'pngjs'
import { requireSettings, siteModule } from './reglages.mjs'

/** Around a cell's content: its focus ring stands 4.5 px off. */
const MARGIN = 6

/**
 * @typedef {{ id: string, etat?: string, index?: number, row?: string, column?: string,
 *   selector?: string, attributes?: Record<string, string> }} Cell
 * @typedef {{ boards: Record<string, readonly Cell[]>, masters: Record<string, { width: number, cells: readonly Cell[] }>,
 *   appOnly: Set<string> }} Catalogue
 */

/**
 * The boards a site compares (its module's `planches()`), with its master components: each state
 * is the component imported with its attributes, on a board generated in memory (generatedBoard),
 * as a board's dc-import would draw it. Boards of the app only have no story on the site: the iOS
 * column says it all.
 * @param {{ boards: Record<string, readonly Cell[]>, masters?: Record<string, { width: number, cells: readonly Cell[] }>, appOnly?: string[] }} planches
 * @returns {Catalogue}
 */
export function catalogueOf({ boards, masters = {}, appOnly = [] }) {
  const all = { ...boards }
  for (const [name, master] of Object.entries(masters)) all[name] = master.cells
  return { boards: all, masters, appOnly: new Set(appOnly) }
}

const escape = (text) =>
  String(text).replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c],
  )

/**
 * A board drawing each state of a master component in a cell of its own, under its data-etat.
 * @param {Catalogue} catalogue @param {string} name
 * @param {{ stylesheet?: string, rootClass: string }} look the canvas's stylesheet, from the
 *   generated board's folder, and the class of its root
 */
export function generatedBoard(catalogue, name, { stylesheet, rootClass }) {
  const master = catalogue.masters[name]
  if (!master) return null
  const cells = master.cells
    .map((cell) => {
      const attributes = Object.entries(cell.attributes)
        .map(([key, value]) => ` ${key}="${escape(value)}"`)
        .join('')
      // The import's own wrapper is display: contents; the div gives the cell its box.
      return `<div data-etat="${escape(cell.id)}" style="width: ${String(master.width)}px"><div><dc-import name="${escape(name)}"${attributes}></dc-import></div></div>`
    })
    .join('')
  const link = stylesheet ? `<link rel="stylesheet" href="${escape(stylesheet)}">` : ''
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8">${link}</head><body><x-dc><div class="${escape(rootClass)}" style="display: flex; flex-direction: column; gap: 48px; padding: 24px; width: ${String(master.width)}px">${cells}</div></x-dc></body></html>`
}

const root = process.cwd()

const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
}

/**
 * /design/… from the design folder, /sb/… from the built Storybook, nothing else.
 * @param {Record<string, string>} mounts @param {(name: string) => string | null} [generated]
 * @returns {Promise<{ server: import('node:http').Server, port: number }>}
 */
export function serve(mounts, generated = () => null) {
  const server = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url ?? '/', 'http://x').pathname)
    const [, mount = '', ...rest] = path.split('/')
    const asked = /^\/design\/etats\/(.+)\.dc\.html$/.exec(path)
    if (asked) {
      const html = generated(asked[1] ?? '')
      response.writeHead(html ? 200 : 404, { 'content-type': 'text/html' })
      response.end(html ?? '')
      return
    }
    const base = mounts[mount]
    const file = base && resolve(base, rest.join('/'))
    if (!file || !(file === base || file.startsWith(base + sep)) || !existsSync(file)) {
      response.writeHead(404)
      response.end()
      return
    }
    response.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' })
    response.end(readFileSync(file))
  })
  return new Promise((ready) =>
    server.listen(0, '127.0.0.1', () => ready({ server, port: server.address().port })),
  )
}

/** What a cell of the board shows, without its captions: by data-etat, or by row × column. */
/**
 * The icons a cell draws, by size: a squashed icon (an svg that shrinks in a flex line, 9 × 16
 * instead of 16 × 16) moves too few pixels for the tolerance, so it is measured on its own
 * (ArtworkCard « En exposition », the owner's review of 5 December 2026).
 */
export function iconMismatches(planche, story) {
  const key = ([width, height]) => `${String(Math.round(width))} × ${String(Math.round(height))}`
  const left = planche.map(key).sort()
  const right = story.map(key).sort()
  if (left.length !== right.length)
    return [`${String(left.length)} icônes sur la planche, ${String(right.length)} dans l'histoire`]
  return left.flatMap((size, index) =>
    size === right[index] ? [] : [`icône ${right[index] ?? ''} au lieu de ${size}`],
  )
}

// What runs in Chromium's pages (page.evaluate), and what drives Chromium below: proved by a run
// of the comparison by hand, never by a unit test (node --test has no browser).
/* node:coverage disable */
/** The sizes of the svg drawn inside a box of the page (in the page's own pixels). */
function iconSizes({ x, y, width, height, within }) {
  const scope = within ? document.querySelector(within) : document
  if (!scope) return []
  return [...scope.querySelectorAll('svg')]
    .map((svg) => svg.getBoundingClientRect())
    .filter((box) => box.width > 0 && box.height > 0)
    .filter((box) => {
      if (within) return true
      const cx = box.x + box.width / 2
      const cy = box.y + box.height / 2
      return cx >= x && cx <= x + width && cy >= y && cy <= y + height
    })
    .map((box) => [box.width, box.height])
}

function locate({ id, row, column, selector, index = 0, rowClass }) {
  // A master component comes in a `display: contents` wrapper (dc-local.js), whose own box is
  // empty, at 0, 0: its children are what shows (ds-oubli-comparer-qr).
  const drawn = (element) =>
    getComputedStyle(element).display === 'contents'
      ? [...element.children].flatMap(drawn)
      : [element]
  const union = (elements) => {
    const boxes = elements.flatMap(drawn).map((element) => element.getBoundingClientRect())
    const x = Math.min(...boxes.map((box) => box.x))
    const y = Math.min(...boxes.map((box) => box.y))
    return {
      x,
      y,
      width: Math.max(...boxes.map((box) => box.right)) - x,
      height: Math.max(...boxes.map((box) => box.bottom)) - y,
    }
  }
  if (selector !== undefined) {
    const element = document.querySelector(selector)
    if (!element?.parentElement) return null
    return { ...union([element]), cell: element.parentElement.getBoundingClientRect().width }
  }
  if (row === undefined) {
    const cell = document.querySelectorAll(`[data-etat="${id}"]`)[index]
    if (!cell) return null
    const parts = [...cell.children].filter((child) => !child.matches('.ds-cap, .ds-spec'))
    if (parts.length === 0) return null
    return { ...union(parts), cell: cell.getBoundingClientRect().width }
  }
  for (const grid of document.querySelectorAll('[style*="grid-template-columns"]')) {
    const children = [...grid.children]
    const columns = children.findIndex((child) => child.textContent?.trim() === column)
    const start = children.findIndex(
      (child) => child.querySelector(rowClass)?.textContent?.trim() === row,
    )
    if (columns < 0 || start < 0) continue
    const holder = children[start + columns]
    const button = holder?.querySelector('button, a')
    if (!button) continue
    return { ...union([button]), cell: holder.getBoundingClientRect().width }
  }
  return null
}

/* node:coverage enable */

/**
 * Whether each face asked is there: one of its declarations loaded is enough. The site's
 * globals.css declares each face a second time with paths Storybook does not serve (404): those end
 * in « error », document.fonts.load() rejects and check() never says yes, so every capture waited
 * the whole 15 s (6 décembre 2026 : --toutes took over an hour and looked stuck after DS-Button).
 * @param {string[]} faces as for document.fonts.load: `[italic ]<weight> <size> "<family>"`
 * @param {{ family: string, style: string, weight: string, status: string }[]} declared
 *   document.fonts' faces
 */
export const facesReady = (faces, declared) =>
  faces.every((face) => {
    const [, italic, weight, family] = /^(italic )?(\d+) \S+ "(.+)"$/.exec(face) ?? []
    return declared.some(
      (font) =>
        font.status === 'loaded' &&
        font.family.replace(/^"|"$/g, '') === family &&
        font.weight === weight &&
        font.style === (italic ? 'italic' : 'normal'),
    )
  })

/* node:coverage disable */
/**
 * Wait until the design system's faces are really there (a page may report its fonts ready
 * before a late stylesheet asks for them: the board's Google Fonts), then two frames for layout.
 * Runs in the page: facesReady comes as its source (the page cannot see this module).
 * @param {{ ready: string, faces: string[] }} options facesReady's source, and the site's faces
 *   (`designSystem.compare.faces`)
 */
async function settle({ ready, faces }) {
  const facesAreReady = new Function(`return ${ready}`)()
  const limit = Date.now() + 15_000
  for (;;) {
    // allSettled: the site's globals.css also declares the faces with paths Vite cannot serve.
    await Promise.allSettled(faces.map((face) => document.fonts.load(face)))
    await document.fonts.ready
    const declared = [...document.fonts].map(({ family, style, weight, status }) => ({
      family,
      style,
      weight,
      status,
    }))
    if (facesAreReady(faces, declared) || Date.now() > limit) break
    await new Promise((done) => setTimeout(done, 100))
  }
  for (let frame = 0; frame < 2; frame++)
    await new Promise((done) => requestAnimationFrame(() => done(undefined)))
}

/** What a story shows: every element in its cell. */
function shown() {
  const parts = [...(document.querySelector('[data-cellule]')?.children ?? [])]
  if (parts.length === 0) return null
  const boxes = parts.map((element) => element.getBoundingClientRect())
  const x = Math.min(...boxes.map((box) => box.x))
  const y = Math.min(...boxes.map((box) => box.y))
  return {
    x,
    y,
    width: Math.max(...boxes.map((box) => box.right)) - x,
    height: Math.max(...boxes.map((box) => box.bottom)) - y,
  }
}

/* node:coverage enable */

const clip = (box) => ({
  x: Math.max(0, box.x - MARGIN),
  y: Math.max(0, box.y - MARGIN),
  width: Math.ceil(box.width + 2 * MARGIN),
  height: Math.ceil(box.height + 2 * MARGIN),
})

/** Two images on one canvas size (the larger), white around, then compared. */
export function difference(left, right) {
  const a = PNG.sync.read(left)
  const b = PNG.sync.read(right)
  const width = Math.max(a.width, b.width)
  const height = Math.max(a.height, b.height)
  const pad = (image) => {
    const out = new PNG({ width, height })
    out.data.fill(255)
    PNG.bitblt(image, out, 0, 0, image.width, image.height, 0, 0)
    return out
  }
  const [x, y] = [pad(a), pad(b)]
  const diff = new PNG({ width, height })
  const pixels = pixelmatch(x.data, y.data, diff.data, width, height, { threshold: 0.15 })
  return {
    ratio: pixels / (width * height),
    sameSize: a.width === b.width && a.height === b.height,
    image: PNG.sync.write(diff),
  }
}

/**
 * The band of an iOS cell beside its board cell, measured on 138 real cells of 15 boards
 * (6 December 2026, 5th to 95th percentile): the ink per point of width, and the height of the ink.
 * iOS draws its text natively, in the phone's width; the board in its column: outside the band, a
 * cell is « à regarder », never a failure (nœud ds-comparer-ios-chiffre).
 * @type {{ encre: [number, number], hauteur: [number, number] }}
 */
export const IOS_BANDS = { encre: [0.72, 1.34], hauteur: [0.81, 1.09] }

/** The ink of an image, in points: pixels away from its corner's colour. */
function inkOf(buffer, scale) {
  const png = PNG.sync.read(buffer)
  const at = (x, y) => (y * png.width + x) * 4
  const bg = png.data.subarray(at(1, 1), at(1, 1) + 3)
  const width = Math.floor(png.width / scale)
  const height = Math.floor(png.height / scale)
  const ink = new Uint8Array(width * height)
  for (let y = 0; y < height * scale; y++)
    for (let x = 0; x < width * scale; x++) {
      const i = at(x, y)
      if ((png.data[i + 3] ?? 0) < 40) continue
      if ([0, 1, 2].some((k) => Math.abs((png.data[i + k] ?? 0) - (bg[k] ?? 0)) > 60))
        ink[Math.floor(y / scale) * width + Math.floor(x / scale)] = 1
    }
  let count = 0
  let [left, right, top, bottom] = [width, -1, height, -1]
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (ink[y * width + x]) {
        count++
        left = Math.min(left, x)
        right = Math.max(right, x)
        top = Math.min(top, y)
        bottom = Math.max(bottom, y)
      }
  return { count, width: Math.max(1, right - left + 1), height: Math.max(1, bottom - top + 1) }
}

/**
 * The iOS cell measured against the board's: ink per point of width (ink missing inside the
 * cell, a word or a dot), and height of the ink (a line more or less). The board is drawn at ×2,
 * the simulator's captures at ×3. Rounded to the hundredth.
 * @param {Buffer} planche @param {Buffer} ios
 */
export function iosFigures(planche, ios) {
  const board = inkOf(planche, 2)
  const phone = inkOf(ios, 3)
  const round = (value) => Math.round(value * 100) / 100
  const encre = round(phone.count / phone.width / Math.max(1e-9, board.count / board.width))
  const hauteur = round(phone.height / board.height)
  const outside = (value, [low, high]) => value < low || value > high
  return {
    encre,
    hauteur,
    aRegarder: outside(encre, IOS_BANDS.encre) || outside(hauteur, IOS_BANDS.hauteur),
  }
}

/** The phone's captures of a board (`designSystem.compare.captures`), when there are some. */
export function phoneCaptures(captures, board) {
  const folder = captures ? join(root, captures, board) : undefined
  return (id) => {
    if (!folder) return null
    const file = join(folder, `${id}.png`)
    return existsSync(file) ? readFileSync(file) : null
  }
}

export function sheet(board, rows, tolerance) {
  const image = (buffer, scale = 2) =>
    buffer
      ? `<img style="zoom: ${String(1 / scale)}" src="data:image/png;base64,${buffer.toString('base64')}">`
      : '<span class="none">—</span>'
  const ios = rows.some((row) => row.ios)
  const lines = rows
    .map(
      (row) => `<tr><th>${row.id}</th><td>${image(row.planche)}</td><td>${image(row.story)}</td>
        <td>${image(row.diff)}</td>${
          row.ratio === null
            ? '<td class="none">app seulement</td>'
            : `<td class="${row.ratio > tolerance ? 'ko' : 'ok'}">${(row.ratio * 100).toFixed(1)} %${row.sameSize ? '' : ' · taille'}</td>`
        }
        ${ios ? `<td>${image(row.ios, 3)}${row.iosFigures ? `<div class="${row.iosFigures.aRegarder ? 'ko' : 'ok'}">encre ×${row.iosFigures.encre.toFixed(2)} · hauteur ×${row.iosFigures.hauteur.toFixed(2)}${row.iosFigures.aRegarder ? ' · à regarder' : ''}</div>` : ''}</td>` : ''}</tr>`,
    )
    .join('')
  return `<!doctype html><meta charset="utf-8"><style>
    body { margin: 0; padding: 24px; font: 13px/18px system-ui; background: #fff; color: #111 }
    h1 { font-size: 16px; margin: 0 0 16px } table { border-collapse: collapse }
    th, td { padding: 6px 12px; border-bottom: 1px solid #e2e0db; text-align: left; vertical-align: middle }
    thead th { font-size: 11px; letter-spacing: .14em; text-transform: uppercase; color: #555 }
    img { display: block } .ko { color: #a3261b; font-weight: 600 } .ok { color: #1f6b3a }
    .none { color: #6b6b6b }
  </style><h1>${board} · planche | Storybook (site) | écart${ios ? ' | iOS (Storybook de l’app)' : ''}</h1>
  <table><thead><tr><th>Case</th><th>Planche</th><th>Storybook</th><th>Écart</th><th>Pixels</th>
  ${ios ? '<th>iOS</th>' : ''}</tr></thead>${lines}</table>`
}

/**
 * A cell's story in the built Storybook: its id is the board's name and the story's export name,
 * which Storybook splits its own way (« 44-55 » becomes « 4455 »): matched without dashes.
 */
export function storyIdFinder(storybook) {
  const index = JSON.parse(readFileSync(join(storybook, 'index.json'), 'utf8'))
  const ids = Object.keys(index.entries ?? {})
  const bare = (text) => text.replace(/-/g, '')
  return (board, cell) => {
    const exact = `${board.toLowerCase()}--${cell}`
    return ids.find((id) => id === exact) ?? ids.find((id) => bare(id) === bare(exact)) ?? exact
  }
}

/**
 * The line that says a board starts, among several (null for one board alone): a run of all the
 * boards writes nothing while a board runs, and looked stuck (6 décembre 2026).
 * @param {string} board @param {number} index from 0 @param {number} total
 */
export const boardStart = (board, index, total) =>
  total > 1 ? `▸ planche ${String(index + 1)} sur ${String(total)} : ${board}` : null

/** The boards a catalogue knows, in its order. @param {Catalogue} catalogue */
export const boardNames = (catalogue) => Object.keys(catalogue.boards)

/**
 * The command line: the boards (DS-Button by default, several by name, all with --toutes), and
 * for a single board its image (--sortie) and some of its cells (--cases). Several boards share
 * one build of Storybook (nœud ds-comparer-un-build: 3 boards were 3 builds, about 10 minutes).
 * @param {string[]} args @param {Catalogue} catalogue
 * @returns {{ boards: string[], only: string[] | undefined, output: string | undefined }}
 */
export function parseComparerArgs(args, catalogue) {
  const valueOf = (flag) => {
    const at = args.indexOf(flag)
    return at >= 0 ? args[at + 1] : undefined
  }
  const named = args.filter(
    (arg, index) =>
      !arg.startsWith('--') && !['--sortie', '--cases'].includes(args[index - 1] ?? ''),
  )
  const known = boardNames(catalogue)
  const chosen = args.includes('--toutes') ? known : named.length ? named : known.slice(0, 1)
  for (const board of chosen)
    if (!(board in catalogue.boards))
      throw new Error(`Planche inconnue : ${board} (connues : ${known.join(', ')})`)
  const output = valueOf('--sortie')
  const cases = valueOf('--cases')
  if (chosen.length > 1 && (output || cases))
    throw new Error('--sortie et --cases vont avec une seule planche.')
  return { boards: chosen, only: cases ? cases.split(',') : undefined, output }
}

/**
 * What a run of the comparison needs: the site's boards, its design folder, and its settings.
 * @typedef {{ catalogue: Catalogue, design: string, faces: string[], tolerance: number,
 *   rowClass: string, captures?: string, look: { stylesheet?: string, rootClass: string } }} Run
 */

/** The generated boards of a run's master components, served under /design/etats/. @param {Run} run */
const generatorOf = (run) => (name) => generatedBoard(run.catalogue, name, run.look)

/* node:coverage disable */
/** Where a cell of the board is (null when the board has none). */
const cellBox = (planche, cell, rowClass) =>
  planche.evaluate(locate, {
    rowClass,
    id: cell.etat ?? cell.id,
    index: cell.index,
    row: cell.row,
    column: cell.column,
    selector: cell.selector,
  })

/* node:coverage enable */

/**
 * The board's cells, the ones asked for (all by default); unknown board: an error.
 * @param {Catalogue} catalogue @param {string} board @param {string[] | undefined} only
 * @returns {readonly Cell[]}
 */
export function cellsOf(catalogue, board, only) {
  const all = catalogue.boards[board]
  const cells = only ? all?.filter((cell) => only.includes(cell.id)) : all
  if (!cells)
    throw new Error(`Planche inconnue : ${board} (connues : ${boardNames(catalogue).join(', ')})`)
  return cells
}

/* node:coverage disable */
/** The board drawn by the canvas's renderer, in a page of `context`, settled. */
async function openBoard(context, { board, port, run }) {
  const canvas = JSON.parse(readFileSync(join(run.design, 'actuel', 'canvas.json'), 'utf8'))
  const master = run.catalogue.masters[board]
  const size = master
    ? { w: master.width + 48, h: 400 * master.cells.length }
    : (canvas.boards?.[`${board}.dc.html`] ?? { w: 1280, h: 1200 })
  const planche = await context.newPage()
  planche.setViewportSize({ width: size.w + 100, height: size.h + 200 })
  const query = new URLSearchParams({
    apres: `${master ? 'etats' : 'actuel'}/${board}.dc.html`,
    w: size.w,
    h: size.h,
  })
  await planche.goto(`http://127.0.0.1:${port}/design/comparer.html?${query}`)
  await planche.waitForSelector('body[data-pret="1"]', { timeout: 20_000 })
  await planche.evaluate(settle, { ready: facesReady.toString(), faces: run.faces })
  return planche
}

/** A cell's capture on its page. */
const shot = (page, box) => page.screenshot({ clip: clip(box), animations: 'disabled' })

/**
 * One cell's story beside the board's cell: the same width and the same fraction of a pixel in
 * its position, otherwise anti-aliasing alone makes the two images differ.
 */
async function captureStory({ planche, story, url, cell, box, run }) {
  await story.setViewportSize({
    width: Math.ceil(box.cell) + 80,
    height: Math.ceil(box.height) + 120,
  })
  await story.goto(url)
  await story.waitForSelector('[data-cellule] > *')
  await story.evaluate(
    ({ width, x, y }) => {
      const holder = document.querySelector('[data-cellule]')
      if (!(holder instanceof HTMLElement)) return
      Object.assign(holder.style, {
        position: 'fixed',
        width: `${width}px`,
        left: `${20 + (x % 1)}px`,
        top: `${20 + (y % 1)}px`,
      })
    },
    { width: box.cell, x: box.x, y: box.y },
  )
  await story.evaluate(settle, { ready: facesReady.toString(), faces: run.faces })
  const own = await story.evaluate(shown)
  if (!own) throw new Error(`${cell.id} : l'histoire ne montre rien`)
  if (process.env.DS_DEBUG) console.log(cell.id, JSON.stringify(box), JSON.stringify(own))
  const icons = iconMismatches(
    await planche.evaluate(iconSizes, { ...box, within: null }),
    await story.evaluate(iconSizes, { ...own, within: '[data-cellule]' }),
  )
  const shots = { planche: await shot(planche, box), story: await shot(story, own) }
  return { ...shots, ...difference(shots.planche, shots.story), icons }
}

/** A row out of tolerance: its pixels, or an icon of another size. */
const outOfTolerance = (row, tolerance) => row.ratio > tolerance || (row.icons?.length ?? 0) > 0

/**
 * The board's image, and the image of its cells out of tolerance alone (<board>-ecarts.png,
 * written only when there is one: the porteur's rule of 4 December 2026).
 */
async function writeSheets(context, board, rows, output, tolerance) {
  const page = await context.newPage()
  await page.setContent(sheet(board, rows, tolerance))
  mkdirSync(dirname(output), { recursive: true })
  await page.screenshot({ path: output, fullPage: true })
  const gaps = rows.filter((row) => outOfTolerance(row, tolerance))
  const gapsOutput = output.replace(/\.png$/, '-ecarts.png')
  if (gaps.length > 0) {
    await page.setContent(sheet(`${board} · écarts`, gaps, tolerance))
    await page.screenshot({ path: gapsOutput, fullPage: true })
  } else rmSync(gapsOutput, { force: true })
}

/**
 * A board's cells beside their stories, in one image; each cell's figures.
 * @param {string} board @param {Run & { storybook: string, output: string, only?: string[] }} run
 */
export async function compare(board, run) {
  const { storybook, output, only, tolerance } = run
  const storyIdOf = storyIdFinder(storybook)
  const cells = cellsOf(run.catalogue, board, only)
  const { server, port } = await serve({ design: run.design, sb: storybook }, generatorOf(run))
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({ deviceScaleFactor: 2 })
    const planche = await openBoard(context, { board, port, run })
    const story = await context.newPage()
    const phone = phoneCaptures(run.captures, board)
    const capture = (cell, box) =>
      captureStory({
        planche,
        story,
        cell,
        box,
        run,
        url: `http://127.0.0.1:${port}/sb/iframe.html?id=${storyIdOf(board, cell.id)}&viewMode=story`,
      })
    const appSide = run.catalogue.appOnly.has(board)
    // A first story, thrown away: the first one of a run settles late (fonts, Storybook's start).
    const firstBox = await cellBox(planche, cells[0], run.rowClass)
    if (firstBox && !appSide) await capture(cells[0], firstBox)
    const rows = []
    for (const cell of cells) {
      const box = await cellBox(planche, cell, run.rowClass)
      if (!box) throw new Error(`${cell.id} : case absente de ${board}`)
      const ios = phone(cell.id)
      if (appSide) {
        rows.push({
          id: cell.id,
          planche: await shot(planche, box),
          story: null,
          diff: null,
          ratio: null,
          sameSize: true,
          ios,
        })
        continue
      }
      // A capture out of tolerance is taken once more before it counts.
      let result = await capture(cell, box)
      if (outOfTolerance(result, tolerance)) result = await capture(cell, box)
      const { planche: left, story: right, ratio, sameSize, image, icons } = result
      rows.push({
        id: cell.id,
        planche: left,
        story: right,
        diff: image,
        ratio,
        sameSize,
        icons,
        ios,
      })
    }
    // The iOS column's figures, beside the board: to look at, never a failure.
    for (const row of rows)
      if (row.ios && row.planche) row.iosFigures = iosFigures(row.planche, row.ios)
    await writeSheets(context, board, rows, output, tolerance)
    return rows.map(({ id, ratio, sameSize, icons = [], iosFigures: figures = null }) => ({
      id,
      ratio,
      sameSize,
      icons,
      ios: figures,
    }))
  } finally {
    await browser.close()
    server.close()
  }
}

/* The command line, after the browser's part above. */
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const settings = requireSettings(root)
  const stop = (message, code = 2) => {
    console.error(message)
    process.exit(code)
  }
  if (!settings.compare)
    stop('Comparaison éteinte : site.config.json n’a pas de « designSystem.compare ».')
  const site = await siteModule(root, settings)
  if (!site.planches || !site.design)
    stop(
      `Le module du site (designSystem.module) doit exporter design(root) et planches() pour comparer.`,
    )
  const catalogue = catalogueOf(await site.planches())
  let parsed
  try {
    parsed = parseComparerArgs(process.argv.slice(2), catalogue)
  } catch (error) {
    stop(error instanceof Error ? error.message : String(error))
  }
  const design = site.design(root)
  if (!design) stop('Maquettes introuvables : le module du site ne trouve pas leur dossier.', 1)
  const { prefix } = settings.classes
  /** @type {Run} */
  const run = {
    catalogue,
    design,
    faces: settings.compare.faces,
    tolerance: settings.compare.tolerance,
    rowClass: settings.compare.rowLabel ?? `.${prefix}body-strong`,
    captures: settings.compare.captures,
    look: {
      stylesheet: settings.compare.stylesheet,
      rootClass: settings.compare.rootClass ?? `${prefix}root`,
    },
  }
  // One build of Storybook, whatever the number of boards.
  const build = spawnSync(
    'pnpm',
    [
      'exec',
      'storybook',
      'build',
      '-c',
      settings.compare.storybook,
      '-o',
      'node_modules/.cache/storybook',
      '--quiet',
    ],
    { cwd: root, stdio: 'inherit' },
  )
  if (build.status !== 0) process.exit(build.status ?? 1)
  const fails = ({ ratio, icons }) => ratio > run.tolerance || icons.length > 0
  const failed = []
  for (const [index, board] of parsed.boards.entries()) {
    const start = boardStart(board, index, parsed.boards.length)
    if (start) console.log(`\n${start}`)
    const output = parsed.output
      ? resolve(parsed.output)
      : join(root, 'node_modules/.cache/ds-comparer', `${board}.png`)
    const results = await compare(board, {
      ...run,
      only: parsed.only,
      storybook: join(root, 'node_modules/.cache/storybook'),
      output,
    })
    for (const result of results)
      console.log(
        `${fails(result) ? '✗' : '✓'} ${result.id.padEnd(28)} ${(result.ratio * 100).toFixed(1).padStart(5)} %${result.sameSize ? '' : ' (taille différente)'}${result.icons.length > 0 ? ` (${result.icons.join(', ')})` : ''}${result.ios ? ` · iOS encre ×${result.ios.encre.toFixed(2)} hauteur ×${result.ios.hauteur.toFixed(2)}${result.ios.aRegarder ? ' à regarder' : ''}` : ''}`,
      )
    const within = results.filter((result) => result.ratio !== null && !fails(result)).length
    const measured = results.filter(({ ratio }) => ratio !== null).length
    if (measured === 0)
      console.log(
        `${board} : composant de l'app seulement, ${String(results.length)} états planche | iOS, sans mesure d'écart.`,
      )
    else console.log(`${board} : ${String(within)}/${String(measured)} états dans la tolérance.`)
    console.log(`Image : ${output}`)
    if (within < results.length)
      console.log(`Écarts seuls : ${output.replace(/\.png$/, '-ecarts.png')}`)
    const toLook = results.filter((result) => result.ios?.aRegarder)
    if (toLook.length > 0)
      console.log(
        `iOS à regarder (hors de la bande, jamais un échec) : ${toLook.map(({ id }) => id).join(', ')}`,
      )
    writeFileSync(output.replace(/\.png$/, '.json'), JSON.stringify(results, null, 2))
    if (results.some(fails)) failed.push(board)
  }
  if (parsed.boards.length > 1)
    console.log(
      `\n${String(parsed.boards.length)} planches, un seul build : ${failed.length ? `écarts sur ${failed.join(', ')}` : 'toutes dans la tolérance'}.`,
    )
  if (failed.length) process.exit(1)
}
/* node:coverage enable */
