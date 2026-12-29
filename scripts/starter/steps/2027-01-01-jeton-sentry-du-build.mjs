// Source maps envoyées à Sentry : le build de l'image du site (ci.yml) lit le secret GitHub
// SENTRY_AUTH_TOKEN, qu'un site nomme alors dans github.secrets de son site.config.json (le test
// des workflows le demande). Le nom seul : un site ne crée le jeton que s'il envoie ses source maps
// (errorTracking.sourceMaps) ; scripts/github-secrets.sh ne le génère pas. Le nom s'insère à sa
// place dans l'ordre, sans toucher au reste du fichier ni à sa mise en forme. Rejouable.

export const why =
  'le build envoie ses source maps à Sentry avec le secret SENTRY_AUTH_TOKEN, nommé dans github.secrets'

export const CONFIG = 'site.config.json'
export const SECRET = 'SENTRY_AUTH_TOKEN'

/** The text of site.config.json with SECRET named in github.secrets, or null: nothing to do. */
export function withSecret(text) {
  const secrets = JSON.parse(text).github?.secrets
  if (!Array.isArray(secrets) || secrets.includes(SECRET)) return null
  // The github object's "secrets" array, the first after `"github"`; the name goes before the
  // first entry that sorts after it, with that entry's own indentation, or after the last.
  const github = text.indexOf('"github"')
  const open = text.indexOf('[', text.indexOf('"secrets"', github))
  const close = text.indexOf(']', open)
  const entries = [...text.slice(open + 1, close).matchAll(/"([^"]+)"/g)]
  const next = entries.find((entry) => entry[1] > SECRET)
  if (next) {
    const at = open + 1 + next.index
    const before = text.slice(open + 1, at).match(/\s*$/)?.[0] ?? ''
    return `${text.slice(0, at)}"${SECRET}",${before || ' '}${text.slice(at)}`
  }
  const last = entries.at(-1)
  if (!last) return `${text.slice(0, open + 1)}"${SECRET}"${text.slice(open + 1)}`
  const end = open + 1 + last.index + last[0].length
  const gap = text.slice(open + 1, open + 1 + last.index).match(/\s*$/)?.[0] ?? ' '
  return `${text.slice(0, end)},${gap || ' '}"${SECRET}"${text.slice(end)}`
}

export function run(site) {
  const text = site.read(CONFIG)
  if (text === null) return
  const next = withSecret(text)
  if (next !== null) site.write(CONFIG, next)
}
