// No design value written by hand on the site: a font size, a line height, a letter spacing, a
// spacing, a height, a width, a rule's thickness, an outline, a radius or an underline's offset
// comes from the tokens (var(--space-4), var(--type-body), var(--border-hairline)…), never as a
// figure in px, rem or em. Colours are another rule (tests/theme-contrast.test.ts). Counted in the
// site's CSS (`designSystem.handValues.styles`, but for `skippedStyles`, its generated tokens) and
// in its screens' TSX (`screens`: Tailwind's arbitrary values such as `h-[44px]`, inline styles
// such as `fontSize: 13`; in src/modules, the ui/ layer and the site folder only); a value right under a comment that
// says why it is off the scales, with « (reported) », is not counted. The count of each file is a
// ratchet: `designSystem.handValues.baseline` holds it, and it may only go down.
//
//   node scripts/design-system/hand-values.mjs                  check, then lower the baseline
//   node scripts/design-system/hand-values.mjs --premiere-fois  write the first baseline
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { requireSettings } from './reglages.mjs'

const cssProperty =
  /(?:^|[;{\s])(font-size|line-height|letter-spacing|padding(?:-[a-z]+)?|margin(?:-[a-z]+)?|gap|row-gap|column-gap|height|min-height|max-height|width|min-width|max-width|border(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?(?:-width)?|border(?:-[a-z]+)*-radius|outline(?:-width|-offset)?|text-underline-offset|text-decoration-thickness)\s*:\s*([^;}]*)/g
const figure = /(?<![\w-])-?\d*\.?\d+(px|rem|em)\b/
const tailwindArbitrary = /\b[a-z][\w-]*-\[-?\d*\.?\d+(px|rem|em)\]/g
const inlineStyle =
  /\b(fontSize|lineHeight|letterSpacing|padding\w*|margin\w*|gap|rowGap|columnGap|height|minHeight|maxHeight|width|minWidth|maxWidth|border\w*Width|border\w*Radius|outline(?:Width|Offset)?|textUnderlineOffset)\s*:\s*-?\d*\.?\d+\b/g

/** The hand-written values of one file's text, by its kind. */
export function handValues(path, text) {
  // A declaration right under a comment saying why it is off the scales, « (reported) » to the
  // canvas, is an eslint-disable: written on purpose, and said.
  const said = text.replace(/\/\*[^*]*?\(reported\)[^*]*?\*\/\s*[\w-]+\s*:[^;}]*/g, '')
  const source = said.replace(/\/\*[\s\S]*?\*\//g, '')
  if (path.endsWith('.css'))
    return [...source.matchAll(cssProperty)].filter((match) => figure.test(match[2] ?? '')).length
  return (
    [...source.matchAll(tailwindArbitrary)].length +
    [...source.matchAll(inlineStyle)].filter((match) => !/:\s*0\b/.test(match[0])).length
  )
}

function walk(folder, keep) {
  let out = []
  let entries
  try {
    entries = readdirSync(folder)
  } catch {
    return out
  }
  for (const entry of entries) {
    const path = join(folder, entry)
    if (statSync(path).isDirectory()) out = out.concat(walk(path, keep))
    else if (keep(path)) out.push(path)
  }
  return out
}

/**
 * The files the rule looks at, from the repository's root.
 * @param {string} root
 * @param {{ styles: string[], skippedStyles: string[], screens: string[] }} settings
 */
export function scannedFiles(root, settings) {
  const rel = (path) => relative(root, path)
  const skipped = new Set(settings.skippedStyles)
  const css = settings.styles
    .flatMap((folder) => walk(join(root, folder), (path) => path.endsWith('.css')))
    .filter((path) => !skipped.has(rel(path)))
  const screens = settings.screens.flatMap((folder) =>
    walk(join(root, folder), (path) => path.endsWith('.tsx') && !path.endsWith('.stories.tsx')),
  )
  // A module's presentation is its ui/ layer (ARCHITECTURE.md) and its site folder, the site's own
  // pages of the module (refonte du kit, K6b: views moved there must stay counted); its domain
  // holds no style.
  const presentation = screens.filter(
    (path) =>
      !rel(path).startsWith('src/modules/') ||
      /^src\/modules\/[^/]+\/(?:ui|site)\//.test(rel(path)),
  )
  return [...new Set([...css, ...presentation].map(rel))].sort()
}

/** Each scanned file with hand values, and its count. */
export function measure(root, settings) {
  return Object.fromEntries(
    scannedFiles(root, settings)
      .map((path) => [path, handValues(path, readFileSync(join(root, path), 'utf8'))])
      .filter(([, count]) => count > 0),
  )
}

/** Files above their baseline (or new with hand values), and files below it (to lower it). */
export function compare(baseline, counts) {
  const above = Object.entries(counts)
    .filter(([path, count]) => count > (baseline[path] ?? 0))
    .map(([path, count]) => `${path} : ${count} (référence ${baseline[path] ?? 0})`)
  const below = Object.entries(baseline)
    .filter(([path, count]) => (counts[path] ?? 0) < count)
    .map(([path]) => path)
  return { above, below }
}

// The command line (it lowers the baseline, never raises it).
/* node:coverage disable */
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const root = process.cwd()
  const { handValues: settings } = requireSettings(root)
  const counts = measure(root, settings)
  const file = join(root, settings.baseline)
  const first = process.argv.includes('--premiere-fois')
  if (!existsSync(file) && !first) {
    console.error(
      `${settings.baseline} absent : node scripts/design-system/hand-values.mjs --premiere-fois écrit la première référence.`,
    )
    process.exit(2)
  }
  const baseline = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
  const { above } = compare(baseline, counts)
  if (above.length > 0 && !first) {
    for (const line of above) console.error(`✗ ${line}`)
    console.error('Le cliquet ne remonte pas : prendre les jetons dans ces fichiers.')
    process.exit(1)
  }
  writeFileSync(file, `${JSON.stringify(counts, null, 2)}\n`)
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0)
  console.log(
    `${settings.baseline} : ${total} valeurs dans ${Object.keys(counts).length} fichiers.`,
  )
}
/* node:coverage enable */
