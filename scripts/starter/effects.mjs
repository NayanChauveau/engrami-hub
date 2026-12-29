// The table « effet sur les autres sites » of a series of the starter (skill kit-site-starter: one
// line per change before each merge into the starter's main), computed instead of written by hand.
// For each commit: the pieces it touches, the sites that have one of them, and what asks a look at
// their update (a migration, site.config.json, the dependencies, a workflow, the production
// compose file, a migration step of the starter). Standard library and the git CLI only.
import { readdirSync, readFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { changedFiles, commitsBetween, log } from './git.mjs'
import { isPerSite, pieceOf } from './manifest.mjs'

/** What, in a commit's files, asks a look at a site's update. */
const LOOKS = [
  [/^src\/migrations\//, 'migration'],
  [/^(site\.config\.json|deploy\/site_config\.py)$|site-config/, 'site.config'],
  [/^package\.json$/, 'dépendances'],
  [/^\.github\/workflows\//, 'workflow'],
  [/^docker-compose\.prod\.yml$/, 'compose'],
  [/^scripts\/starter\/steps\/.+\.mjs$/, 'étape de migration'],
]

/**
 * The site in `dir`, if it follows the starter: a `.starter.json` naming the starter (its
 * `repository` ends with « site-starter »). A folder without one, or whose file goes away or is
 * half written while it is read (another process's folder, next to it), is no site.
 * @returns {{ name: string, pieces: string[], version: string }[]}
 */
export function siteIn(dir) {
  let record
  try {
    record = JSON.parse(readFileSync(join(dir, '.starter.json'), 'utf8'))
  } catch {
    return []
  }
  return /site-starter$/.test(String(record?.repository ?? ''))
    ? [{ name: basename(resolve(dir)), pieces: record.pieces ?? [], version: record.version ?? '' }]
    : []
}

/**
 * The sites that follow the starter, next to it: each folder of `parent` that is one (siteIn).
 * @returns {{ name: string, pieces: string[], version: string }[]}
 */
export function siblingSites(parent) {
  return readdirSync(parent, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => siteIn(join(parent, entry.name)))
}

/**
 * @param {{ dir: string, from: string, to: string, manifest: import('./manifest.mjs').Manifest,
 *   sites: { name: string, pieces: string[] }[] }} options
 * @returns {string} the table, in Markdown, with a count by site above it
 */
export function effectsTable({ dir, from, to, manifest, sites }) {
  const subjects = new Map(
    log(dir, from, to).map((line) => [line.slice(0, line.indexOf(' ')), line]),
  )
  const counts = new Map(sites.map((site) => [site.name, 0]))
  const rows = commitsBetween(dir, from, to).map((sha) => {
    const files = changedFiles(dir, sha)
    const pieces = [
      ...new Set(
        files.flatMap((path) => {
          if (isPerSite(manifest, path)) return []
          const piece = pieceOf(manifest, path)
          return piece ? [piece] : []
        }),
      ),
    ]
    const touched = sites.filter((site) => site.pieces.some((piece) => pieces.includes(piece)))
    for (const site of touched) counts.set(site.name, (counts.get(site.name) ?? 0) + 1)
    const looks = [
      ...new Set(
        files.flatMap((path) =>
          LOOKS.filter(([pattern]) => pattern.test(path)).map(([, look]) => look),
        ),
      ),
    ]
    const subject = (subjects.get(sha) ?? sha).slice(sha.length + 1).replaceAll('|', '/')
    return `| ${sha} | ${subject} | ${pieces.join(', ') || '(fichiers du site)'} | ${touched.map((site) => site.name).join(', ') || '—'} | ${looks.join(', ')} |`
  })
  return [
    `Effet sur les autres sites, ${from} → ${to} : ${rows.length} commits hors fusions.`,
    `Commits qui touchent une pièce de chaque site : ${[...counts].map(([name, count]) => `${name} ${count}`).join(', ') || 'aucun site'}.`,
    '',
    '| commit | sujet | pièces | sites touchés | à regarder |',
    '| --- | --- | --- | --- | --- |',
    ...rows,
    '',
  ].join('\n')
}
