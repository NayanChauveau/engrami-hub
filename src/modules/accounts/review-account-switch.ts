import type { SiteConfig } from '@/core/site'

/**
 * Whether the site has a store review account (`modules.accounts.reviewAccount` of
 * site.config.json). Off by default: no « Compte de démonstration » in the administration, and every
 * address signs in by the code sent to it.
 */
export function reviewAccountOn(config: { modules: Pick<SiteConfig['modules'], 'accounts'> }) {
  return config.modules.accounts?.reviewAccount === true
}
