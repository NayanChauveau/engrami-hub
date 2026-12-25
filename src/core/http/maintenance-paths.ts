import { site, type SiteConfig } from '@/core/site'

/** The paths of site.config.json (`maintenance.openPaths`) that stay open during maintenance. */
export const openDuringMaintenance: readonly string[] = site.maintenance?.openPaths ?? []

/** A site's `maintenance.accountPaths`: absent, no path opens to a signed-in account (as before). */
export function accountPathsOf(
  config: Pick<Partial<SiteConfig>, 'maintenance'>,
): readonly string[] {
  return config.maintenance?.accountPaths ?? []
}

/**
 * The paths of site.config.json (`maintenance.accountPaths`) open to any signed-in account during
 * maintenance, not to a visitor without one: an app's API, which its accounts reach signed in.
 */
export const openToAccounts: readonly string[] = accountPathsOf(site)

/**
 * Whether a path stays open during maintenance (`maintenance.openPaths` of site.config.json): the
 * site's locale (identity.locales) is left aside, each entry opens itself and what is under it, `*` matches one segment. An unknown path
 * is closed.
 */
export function openPath(
  pathname: string | null,
  open: readonly string[] = openDuringMaintenance,
  locales: readonly string[] = site.identity.locales,
) {
  if (!pathname) return false
  const segments = pathname.split('/').filter(Boolean)
  if (segments[0] !== undefined && locales.includes(segments[0])) segments.shift()
  return open.some((entry) => {
    const wanted = entry.split('/').filter(Boolean)
    return (
      wanted.length > 0 &&
      wanted.length <= segments.length &&
      wanted.every((part, index) => part === '*' || part === segments[index])
    )
  })
}

/**
 * Whether a path stays open during maintenance to this request because it is signed in
 * (`maintenance.accountPaths`, matched like `openPath`): any account, not only the administrators
 * and the « Comptes de test ». Without an account, never.
 */
export function openToAccount(
  pathname: string | null,
  signedIn: boolean,
  open: readonly string[] = openToAccounts,
  locales: readonly string[] = site.identity.locales,
) {
  return signedIn && openPath(pathname, open, locales)
}
