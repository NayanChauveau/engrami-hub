// The site's own secrets, named one by one in the deploy workflows (never `toJSON(secrets)`, which
// gave every secret of the repository, production's included, to any job and any branch). The block
// between the two marker lines of deploy.yml and deploy-preprod.yml is written from site.config.json
// (deploy.requiredSecrets, optionalSecrets): `node scripts/workflow-secrets.mjs --ecrire`. A stage
// never reads a production-only secret (every *_LIVE_* one and deploy.productionOnlySecrets): its
// line holds '' instead. scripts/starter-update.mjs writes the same block into the starter's copy of
// these files before merging or comparing them, so the block is the site's own and never a drift.
// Standard library only (runs before `pnpm install`). Same rule as deploy/site_config.py
// (production_only, LIVE_SECRET).

/** The deploy workflows and the stage each one deploys. */
export const WORKFLOW_STAGES = {
  '.github/workflows/deploy.yml': 'production',
  '.github/workflows/deploy-preprod.yml': 'preprod',
}

const INDENT = '      '
export const BEGIN = `${INDENT}# Secrets du site, un par un (site.config.json : deploy.requiredSecrets, optionalSecrets).`
export const HINT = `${INDENT}# Écrit par node scripts/workflow-secrets.mjs --ecrire : ne pas modifier à la main.`
export const END = `${INDENT}# Fin des secrets du site.`
const LIVE_SECRET = /(?:^|_)LIVE(?:_|$)/
/** Same names as deploy/site_config.py (REALTIME_SECRETS). */
export const REALTIME_SECRETS = ['REALTIME_API_KEY', 'REALTIME_TOKEN_PRIVATE_KEY']
const SECRET_NAME = /^[A-Z][A-Z0-9_]*$/

/**
 * @typedef {{ deploy?: { requiredSecrets?: string[], optionalSecrets?: string[],
 *   productionOnlySecrets?: string[], realtime?: boolean } }} SiteConfig
 */

/** @param {SiteConfig} config @returns {string[]} */
export function siteSecrets(config) {
  const deploy = config.deploy ?? {}
  // Same default as deploy/site_config.py.
  const names = [
    ...(deploy.requiredSecrets ?? ['POSTGRES_PASSWORD']),
    ...(deploy.optionalSecrets ?? []),
    // deploy.realtime: the kit's own two (deploy/site_config.py, REALTIME_SECRETS); the public key
    // is derived from the private one by deploy/dispatch.py, never a secret.
    ...(deploy.realtime === true ? REALTIME_SECRETS : []),
  ]
  for (const name of names)
    if (!SECRET_NAME.test(name))
      throw new Error(`site.config.json : nom de secret invalide ${name}`)
  return [...new Set(names)]
}

/** @param {string} name @param {SiteConfig} config @returns {boolean} */
export const productionOnly = (name, config) =>
  LIVE_SECRET.test(name) || (config.deploy?.productionOnlySecrets ?? []).includes(name)

/**
 * The block's lines for a stage: `NAME: ${{ secrets.NAME }}`, or `NAME: ''` outside production
 * for a production-only secret.
 * @param {SiteConfig} config @param {string} stage @returns {string}
 */
export function renderBlock(config, stage) {
  const lines = siteSecrets(config).map((name) =>
    stage !== 'production' && productionOnly(name, config)
      ? `${INDENT}${name}: '' # production seule`
      : `${INDENT}${name}: \${{ secrets.${name} }}`,
  )
  return [BEGIN, HINT, ...lines, END].join('\n')
}

/**
 * `text` (the workflow at `path`) with its block written from `config`; any other file, or a
 * workflow without the block (an older starter), unchanged.
 * @param {string} path @param {string} text @param {SiteConfig} config @returns {string}
 */
export function withSiteSecrets(path, text, config) {
  const stage = WORKFLOW_STAGES[path]
  if (!stage) return text
  const begin = text.indexOf(`${BEGIN}\n`)
  const end = text.indexOf(`${END}\n`, begin)
  if (begin === -1 || end === -1) return text
  return text.slice(0, begin) + renderBlock(config, stage) + text.slice(end + END.length)
}

/**
 * The workflows whose block differs from site.config.json (or that have no block at all).
 * @param {(path: string) => string | null} read @param {SiteConfig} config @returns {string[]}
 */
export function outOfSync(read, config) {
  return Object.keys(WORKFLOW_STAGES).filter((path) => {
    const text = read(path)
    if (text === null) return false
    return !text.includes(`${BEGIN}\n`) || withSiteSecrets(path, text, config) !== text
  })
}
