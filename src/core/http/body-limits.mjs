// The largest request body accepted (third list of the sites going up to prochaine, 25 December
// 2026): 1 MB everywhere, as before, except on the paths a site names in site.config.json
// (`requests.bodyLimits`, each with its own limit, 50 MB at most). The proxy (src/core/http/proxy.ts)
// refuses a longer body with 413; next.config.mjs lets Next.js buffer up to the largest limit, so a
// named path's body is never cut. Standard library only: next.config.mjs loads it in Node.

export const DEFAULT_BODY_BYTES = 1024 * 1024
const MAX_BODY_BYTES = 50 * 1024 * 1024

/**
 * The site's limits, checked: a list of { path, maxBytes }, each path starting with /, each size
 * between 1 byte and 50 MB. Throws, naming the entry.
 * @param {unknown} limits
 * @returns {{ path: string, maxBytes: number }[]}
 */
export function checkedBodyLimits(limits = []) {
  if (!Array.isArray(limits))
    throw new Error('site.config.json : « requests.bodyLimits » attendu comme une liste.')
  limits.forEach((limit, index) => {
    const where = `site.config.json, requests.bodyLimits ${index + 1}`
    if (typeof limit?.path !== 'string' || !/^\/[^\s?#]*$/.test(limit.path))
      throw new Error(`${where} : path attendu comme un chemin (/…).`)
    if (!Number.isInteger(limit.maxBytes) || limit.maxBytes < 1 || limit.maxBytes > MAX_BODY_BYTES)
      throw new Error(`${where} : maxBytes attendu entre 1 et ${MAX_BODY_BYTES} octets.`)
  })
  return limits
}

/**
 * The limit of a path: its own if a site names it (or a path above it), 1 MB otherwise.
 * @param {string} pathname
 * @param {readonly { path: string, maxBytes: number }[]} [limits]
 * @returns {number}
 */
export function bodyLimitFor(pathname, limits = []) {
  const own = limits.find(({ path }) => pathname === path || pathname.startsWith(`${path}/`))
  return own ? own.maxBytes : DEFAULT_BODY_BYTES
}

/**
 * What Next.js may buffer before the proxy: the largest limit, never below 1 MB.
 * @param {readonly { path: string, maxBytes: number }[]} [limits]
 * @returns {number}
 */
export function largestBodyLimit(limits = []) {
  return Math.max(DEFAULT_BODY_BYTES, ...limits.map(({ maxBytes }) => maxBytes))
}
