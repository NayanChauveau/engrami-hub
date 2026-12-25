// A site's own permanent redirects (point 6 of the second list of the sites going up to prochaine,
// 25 December 2026): site.config.json `redirects`, each { from, to }, served by next.config.mjs as
// 308 (an old address of a page that moved, say). Both are paths of the site: never another
// domain, never a protocol-relative address (no open redirect). Standard library only:
// next.config.mjs loads it in Node, before any TypeScript.

/** A path of the site: one leading slash, never two, no backslash, no scheme. */
const PATH = /^\/(?!\/)[^\s\\:?#]*$/

/**
 * The site's redirects, checked, as Next.js wants them (permanent: 308). Throws, naming the entry.
 * @param {unknown} entries
 * @returns {{ source: string, destination: string, permanent: true }[]}
 */
export function siteRedirects(entries = []) {
  if (!Array.isArray(entries))
    throw new Error('site.config.json : « redirects » attendu comme une liste de { from, to }.')
  if (entries.length > 50) throw new Error('site.config.json : 50 redirections au plus.')
  return entries.map((entry, index) => {
    const where = `site.config.json, redirection ${index + 1}`
    if (typeof entry?.from !== 'string' || !PATH.test(entry.from))
      throw new Error(`${where} : « from » attendu comme un chemin du site (/…).`)
    if (typeof entry?.to !== 'string' || !PATH.test(entry.to))
      throw new Error(
        `${where} : « to » attendu comme un chemin du site (/…), jamais un autre domaine.`,
      )
    if (entry.from === entry.to)
      throw new Error(`${where} : une page ne redirige pas vers elle-même.`)
    return { source: entry.from, destination: entry.to, permanent: true }
  })
}
