// A site's own HTTP headers (point 2 of the sites going up to prochaine, 25 December 2026): the
// rules of src/site/headers.mjs (a file of the site, perSite), added by next.config.mjs after the
// kit's. A site adds what its own pages need (a sandbox for the files it serves, say); it never
// replaces the kit's security baseline on every page. Standard library only: next.config.mjs
// loads it in Node, before any TypeScript.
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** The headers of the kit's baseline (next.config.mjs `security`) a site may not set everywhere. */
const BASELINE = new Set([
  'content-security-policy',
  'x-frame-options',
  'strict-transport-security',
  'x-content-type-options',
  'referrer-policy',
  'permissions-policy',
])
/** The sources that match every page. */
const EVERYWHERE = new Set(['/:path*', '/(.*)', '/:path(.*)'])

/**
 * The site's rules, checked: a list of `{ source, headers: [{ key, value }] }`, each source a path
 * (starting with /), never a baseline header on every page. Throws, naming the rule, otherwise.
 * @param {unknown} rules
 * @returns {{ source: string, headers: { key: string, value: string }[] }[]}
 */
export function checkedSiteHeaders(rules) {
  if (!Array.isArray(rules))
    throw new Error('src/site/headers.mjs : une liste de règles { source, headers } attendue.')
  rules.forEach((rule, index) => {
    const where = `src/site/headers.mjs, règle ${index + 1}`
    if (typeof rule?.source !== 'string' || !rule.source.startsWith('/'))
      throw new Error(`${where} : source attendue comme un chemin (/…).`)
    if (!Array.isArray(rule.headers)) throw new Error(`${where} : headers attendu comme une liste.`)
    rule.headers.forEach((header, place) => {
      if (typeof header?.key !== 'string' || typeof header?.value !== 'string')
        throw new Error(`${where} : en-tête ${place + 1} attendu comme { key, value } en texte.`)
      if (EVERYWHERE.has(rule.source) && BASELINE.has(header.key.toLowerCase()))
        throw new Error(
          `${where} : ${header.key} sur toutes les pages remplacerait la base de sécurité du kit ; le poser sur les chemins qui en ont besoin.`,
        )
    })
  })
  return rules
}

/**
 * The rules of the site's file at `url` (`siteHeaders`), checked; none when the site has no such
 * file (a site from before this point keeps building).
 * @param {URL} url
 */
export async function readSiteHeaders(url) {
  if (!existsSync(fileURLToPath(url))) return []
  const loaded = await import(url.href)
  return checkedSiteHeaders(loaded.siteHeaders ?? [])
}
