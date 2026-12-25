/**
 * The deploy stage a server runs as (site.config.json, deploy.stages; deploy/site_config.py):
 * `production`, or a stage such as `preprod`, a copy of the site next to production with its own
 * database and host. What only a stage may do (simulated payments, a site's demonstration data)
 * asks `preproductionStage` first: all three of these must hold, each set by the deploy itself.
 *
 * - DEPLOY_STAGE names a stage other than production (docker-compose.prod.yml, SITE_STAGE);
 * - the database's name ends with `_<stage>` (deploy/site_config.py names it so);
 * - the site's address starts with `<stage>.` (preprod.example.com).
 *
 * Anywhere else, production included and a server missing one of them, the answer is null.
 */
/** The server's environment: DEPLOY_STAGE, DATABASE_URL and APP_URL are read. */
export type StageEnvironment = Record<string, string | undefined>

const STAGE_NAME = /^[a-z][a-z0-9]{1,15}$/

export function preproductionStage(environment: StageEnvironment): string | null {
  const stage = environment['DEPLOY_STAGE'] ?? ''
  if (stage === 'production' || !STAGE_NAME.test(stage)) return null
  try {
    const database = new URL(environment['DATABASE_URL'] ?? '')
    const site = new URL(environment['APP_URL'] ?? '')
    if (!['postgres:', 'postgresql:'].includes(database.protocol)) return null
    if (!database.pathname.endsWith(`_${stage}`)) return null
    if (site.protocol !== 'https:' || !site.hostname.startsWith(`${stage}.`)) return null
  } catch {
    return null
  }
  return stage
}
