import { site } from './site'
import { preproductionStage, type StageEnvironment } from './stage'

/**
 * The URL scheme of the site's app this server trusts (site.config.json, modules.accounts): the
 * stage's own app on a preproduction stage that declares one (stageSchemes), else mobileScheme.
 * Production always gets mobileScheme.
 */
export function mobileScheme(
  environment: StageEnvironment = process.env,
  accounts = site.modules.accounts,
): string | undefined {
  const stage = preproductionStage(environment)
  return (stage ? accounts?.stageSchemes?.[stage] : undefined) ?? accounts?.mobileScheme
}
