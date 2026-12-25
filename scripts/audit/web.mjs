#!/usr/bin/env node
/**
 * The site's code sent to browsers, measured on a production build (pnpm audits --avec suite, through
 * tests/run.mjs; or by hand after `pnpm build`):
 *
 *   node scripts/audit/web.mjs [--build <dossier>] [--sortie <fichier.json>]
 *
 * Every JavaScript and CSS file under <build>/static: its size, and its size once compressed
 * (gzip, as the proxy sends it). The weight of each page, as a visitor loads it, comes from
 * Lighthouse (tests/performance.ts, PERFORMANCE_JSON).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { gzipSync } from 'node:zlib'
import { measures } from './measures.mjs'

/** One compressed script above this delays every page that loads it. */
export const LARGE_CHUNK = 200 * 1024

/**
 * @param {{ path: string, bytes: number, gzip: number }[]} files
 * @param {string} [label] where the build came from, for the notes
 */
export function webMeasures(files, label = '', now = new Date()) {
  const of = (extension) => files.filter((file) => file.path.endsWith(extension))
  const sum = (list, key) => list.reduce((total, file) => total + file[key], 0)
  const scripts = of('.js')
  const styles = of('.css')
  const large = scripts
    .filter((file) => file.gzip >= LARGE_CHUNK)
    .toSorted((a, b) => b.gzip - a.gzip)
  const top = scripts.toSorted((a, b) => b.gzip - a.gzip).slice(0, 5)
  const kb = (bytes) => `${Math.round(bytes / 1024)} Ko`
  return measures('paquet-web', 'Paquet JavaScript et CSS du site', {
    now,
    metrics: [
      {
        id: 'web.js.gzip',
        label: 'JavaScript, compressé (tout le site)',
        value: sum(scripts, 'gzip'),
        unit: 'bytes',
        better: 'lower',
      },
      {
        id: 'web.js.bytes',
        label: 'JavaScript, non compressé',
        value: sum(scripts, 'bytes'),
        unit: 'bytes',
        better: 'lower',
      },
      {
        id: 'web.css.gzip',
        label: 'CSS, compressé',
        value: sum(styles, 'gzip'),
        unit: 'bytes',
        better: 'lower',
      },
      {
        id: 'web.js.fichiers',
        label: 'Fichiers JavaScript',
        value: scripts.length,
        unit: 'count',
        better: 'lower',
      },
      {
        id: 'web.js.plus-gros',
        label: 'Plus gros fichier JavaScript, compressé',
        value: top[0]?.gzip ?? 0,
        unit: 'bytes',
        better: 'lower',
      },
    ],
    findings: large.map((file) => ({
      level: /** @type {const} */ ('attention'),
      text: `${file.path} pèse ${kb(file.gzip)} compressé : le découper ou charger ce qu'il contient plus tard (import dynamique).`,
    })),
    notes: [
      `${label ? `Build : ${label}. ` : ''}Les plus gros : ${top.map((file) => `${file.path} (${kb(file.gzip)})`).join(', ') || 'aucun'}.`,
    ],
  })
}

/** @param {string} directory @returns {string[]} */
function walk(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    return entry.isDirectory() ? walk(path) : [path]
  })
}

/** @param {string} build */
export function readBuild(build) {
  const root = join(build, 'static')
  if (!existsSync(join(build, 'BUILD_ID')) || !existsSync(root))
    throw new Error(`Pas de build de production dans ${build} : lancer pnpm build d’abord.`)
  return walk(root)
    .filter((path) => /\.(js|css)$/.test(path))
    .map((path) => {
      const content = readFileSync(path)
      return {
        path: relative(root, path),
        bytes: statSync(path).size,
        gzip: gzipSync(content, { level: 9 }).length,
      }
    })
}

function main() {
  const { values } = parseArgs({
    options: { build: { type: 'string', default: '.next' }, sortie: { type: 'string' } },
  })
  const result = webMeasures(readBuild(values.build), values.build)
  const text = `${JSON.stringify(result, null, 2)}\n`
  if (values.sortie) {
    mkdirSync(dirname(values.sortie), { recursive: true })
    writeFileSync(values.sortie, text)
    console.log(`${result.title} : mesures dans ${values.sortie}.`)
  } else process.stdout.write(text)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    main()
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
