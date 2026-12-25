#!/usr/bin/env node
/**
 * The images served without several widths (srcset) or a modern format, read in the code without
 * starting the site (pnpm audits). The release's performance audit asked for it (8 décembre 2026,
 * « un contrôle du poids des images servies »); Lighthouse measures only the pages of its budget.
 *
 *   node scripts/qualite/images.mjs [--racine <dossier>] [--json <fichier>]
 *
 * Found:
 * - a Payload upload collection that takes images without `imageSizes` (one width: no srcset
 *   possible), or whose sizes are never WebP or AVIF (`formatOptions`);
 * - an `<img>` of the code (.tsx, the administration aside) without `srcSet` (an SVG or a
 *   data: URL aside), and a next/image `<Image … unoptimized>`;
 * - a JPEG, PNG or GIF of public/ heavier than PUBLIC_LIMIT, sent as is to every visitor.
 * An upload collection private on purpose (read by the team only, never in a page) says so in
 * audits.site.json: { "images": { "privees": { "artwork-originals": "why" } } }.
 *
 * Reads only, never blocks: the findings go to the release's audit.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { enterRoot, option, writeMeasure } from './outils.mjs'

/** A raster file of public/ above this is worth a modern format or a smaller size. */
export const PUBLIC_LIMIT = 150 * 1024

/**
 * The block of an object that starts at `open` (the index of its `{`), braces balanced.
 * @param {string} text @param {number} open
 */
function block(text, open) {
  let depth = 0
  for (let index = open; index < text.length; index++) {
    if (text[index] === '{') depth++
    else if (text[index] === '}' && --depth === 0) return text.slice(open, index + 1)
  }
  return text.slice(open)
}

const lineOf = (text, at) => text.slice(0, at).split('\n').length

/** The code without its comments, same length and lines: a `<img>` in a comment is no image. */
/** @param {string} text @returns {string} */
export const withoutComments = (text) =>
  text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (comment) => comment.replace(/[^\n]/g, ' '))

/** The kit's upload collections never shown in a page, each with its reason (by slug). */
export const KIT_PRIVATE = {
  'customer-photos': 'photos envoyées par les clients, lues par l’équipe seulement',
}
/** Folders of the administration: its images are not the visitors'. */
const ADMIN = /(^|\/)admin\//

/**
 * The upload collections that take images, and what they lack.
 * @param {{ path: string, text: string }[]} files @param {Record<string, string>} [privees] by slug
 */
export function uploadFindings(files, privees = {}) {
  const found = []
  for (const file of files) {
    for (const match of file.text.matchAll(/\bupload\s*:\s*\{/g)) {
      const config = block(file.text, (match.index ?? 0) + match[0].length - 1)
      // Payload's global upload settings (limits) take no images of their own.
      if (!/\b(mimeTypes|imageSizes|staticDir)\b/.test(config)) continue
      const types = /mimeTypes\s*:\s*\[([^\]]*)\]/.exec(config)?.[1] ?? "'image/*'"
      if (!/image\//.test(types)) continue
      const before = file.text.slice(Math.max(0, (match.index ?? 0) - 1500), match.index)
      const slug = [...before.matchAll(/\bslug\s*:\s*['"]([\w-]+)['"]/g)].at(-1)?.[1] ?? '?'
      if (slug in privees) continue
      const where = `${file.path}:${String(lineOf(file.text, match.index ?? 0))}`
      if (!/\bimageSizes\s*:/.test(config))
        found.push({
          collection: slug,
          constat: 'une seule largeur (pas d’imageSizes) : pas de srcset',
          endroit: where,
        })
      else if (!/format\s*:\s*['"](webp|avif)['"]/.test(config))
        found.push({
          collection: slug,
          constat: 'ses tailles ne sont ni WebP ni AVIF (formatOptions)',
          endroit: where,
        })
    }
  }
  return found
}

/**
 * The `<img>` without srcSet and the next/image left unoptimized.
 * @param {{ path: string, text: string }[]} files .tsx
 */
export function tagFindings(files) {
  const found = []
  for (const { path, text } of files) {
    if (ADMIN.test(path)) continue
    const file = { path, text: withoutComments(text) }
    for (const match of file.text.matchAll(/<img\b[^>]*?\/?>/gs)) {
      const tag = match[0]
      if (/\bsrcSet\b/.test(tag) || /src=\{?['"`](data:|[^'"`]*\.svg)/.test(tag)) continue
      found.push({
        endroit: `${file.path}:${String(lineOf(file.text, match.index ?? 0))}`,
        constat: '<img> sans srcSet : une seule largeur pour tous les écrans',
      })
    }
    for (const match of file.text.matchAll(/<Image\b[^>]*?\bunoptimized\b[^>]*?>/gs))
      found.push({
        endroit: `${file.path}:${String(lineOf(file.text, match.index ?? 0))}`,
        constat: 'next/image unoptimized : ni largeurs ni format moderne',
      })
  }
  return found
}

/**
 * @param {{ path: string, bytes: number }[]} files of public/
 * @param {number} [limit]
 */
export function publicFindings(files, limit = PUBLIC_LIMIT) {
  return files
    .filter((file) => /\.(jpe?g|png|gif)$/i.test(file.path) && file.bytes > limit)
    .map((file) => ({
      endroit: file.path,
      constat: `${String(Math.round(file.bytes / 1024))} Ko sans format moderne (WebP, AVIF)`,
    }))
}

/** @param {string} dir @returns {string[]} */
function walk(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (name === 'node_modules' || name.startsWith('.')) return []
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

// The command line, run by the audits in a child process.
/* node:coverage disable */
function main(argv) {
  enterRoot(argv)
  const code = walk('src')
    .filter(
      (path) =>
        /\.tsx?$/.test(path) && !path.includes('migrations') && !path.includes('payload-types'),
    )
    .map((path) => ({ path, text: readFileSync(path, 'utf8') }))
  const config = existsSync('audits.site.json')
    ? JSON.parse(readFileSync('audits.site.json', 'utf8'))
    : {}
  const uploads = uploadFindings(code, { ...KIT_PRIVATE, ...(config.images?.privees ?? {}) })
  const tags = tagFindings(code.filter((file) => file.path.endsWith('.tsx')))
  const heavy = publicFindings(walk('public').map((path) => ({ path, bytes: statSync(path).size })))
  const constats = [...uploads, ...tags, ...heavy]
  writeMeasure(option(argv, '--json'), {
    outil: 'images',
    ok: true,
    chiffres: { collections: uploads.length, balises: tags.length, fichiers_publics: heavy.length },
    constats,
  })
  console.log(`${String(constats.length)} image(s) sans srcset ou sans format moderne.`)
  for (const entry of constats) console.log(`- ${Object.values(entry).join(' · ')}`)
  return 0
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  process.exit(main(process.argv.slice(2)))
/* node:coverage enable */
