// The deploy lines of the starter's pieces a site does not have: their secrets (manifest `secrets`)
// in the workflows, docker-compose.prod.yml and .env.example, and their rate-limited Traefik rules
// (manifest `rateLimitedPaths`) in docker-compose.prod.yml. scripts/starter-update.mjs takes them out
// of both starter versions before merging, so an update neither brings them into a site without
// the piece nor undoes their removal (pnpm module:remove). Standard library only (runs before
// `pnpm install`).

/** @typedef {import('./manifest.mjs').Manifest} Manifest */
/** @typedef {{ secrets: string[], rateLimitedPaths: string[] }} DeployItems */

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The secrets and rate-limited rules of the pieces absent from `installed`, in any of `manifests`,
 * except those an installed piece also declares.
 * @param {Manifest[]} manifests @param {string[]} installed @returns {DeployItems}
 */
export function absentDeployItems(manifests, installed) {
  const entries = manifests.flatMap((manifest) => Object.entries(manifest.pieces))
  const pick = (key) => {
    const kept = new Set(
      entries.filter(([name]) => installed.includes(name)).flatMap(([, piece]) => piece[key] ?? []),
    )
    const absent = entries
      .filter(([name]) => !installed.includes(name))
      .flatMap(([, piece]) => piece[key] ?? [])
    return [...new Set(absent)].filter((item) => !kept.has(item))
  }
  return { secrets: pick('secrets'), rateLimitedPaths: pick('rateLimitedPaths') }
}

/**
 * The files whose deploy lines depend on the site's pieces (withoutDeployItems may change them).
 * @param {string} path @returns {boolean}
 */
export const holdsDeployItems = (path) =>
  /^\.github\/workflows\/[^/]+\.ya?ml$/.test(path) ||
  path === 'docker-compose.prod.yml' ||
  path === '.env.example'

/**
 * `text` (the file at `path`) without those deploy lines. A rate-limited rule is removed with the
 * ` || ` that joins it to the previous one, so it must not be the first of its router's rule.
 * @param {string} path @param {string} text @param {DeployItems} items @returns {string}
 */
export function withoutDeployItems(path, text, { secrets, rateLimitedPaths }) {
  let result = text
  for (const name of secrets) {
    if (/^\.github\/workflows\/[^/]+\.ya?ml$/.test(path))
      result = result.replace(
        new RegExp(`^[ \\t]*${name}: \\$\\{\\{ secrets\\.${name} \\}\\}[ \\t]*\\n`, 'gm'),
        '',
      )
    if (path === 'docker-compose.prod.yml')
      result = result.replace(
        new RegExp(`^[ \\t]*${name}: \\$\\{${name}(?:[:?-][^}]*)?\\}[ \\t]*\\n`, 'gm'),
        '',
      )
    if (path === '.env.example')
      result = result.replace(
        new RegExp(`^(?:# ${name}\\b.*\\n(?:#.*\\n)*)?${name}=.*\\n`, 'gm'),
        '',
      )
  }
  if (path === 'docker-compose.prod.yml')
    for (const rule of rateLimitedPaths)
      result = result.replace(new RegExp(` \\|\\| ${escape(rule)}`, 'g'), '')
  return result
}
