import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { cache } from 'react'
import { getPayload } from 'payload'
import config from '@payload-config'
import type { Locale } from '@/core/i18n/locales'
import { messages } from '@/core/i18n/messages'
import { robots } from './seo'
import {
  canSeeThroughMaintenance,
  canTestDuringMaintenance,
  testerEmails,
} from '@/core/payload/access'
import { totpDisabled } from '@/core/admin/totp'
import { currentOpeningRefusals, openToPublic } from '@/core/payload/globals/SiteSettings'
import { site } from '@/core/site'
import { openPath, openToAccount } from './maintenance-paths'
import { PATHNAME_HEADER } from './proxy'
import { siteSettingsOf } from './site-settings-cache'

export interface MaintenanceState {
  /** The "Site en maintenance" box is ticked in the administration. */
  active: boolean
  /** The request comes from a visitor who must see the maintenance page instead of the site. */
  visitorBlocked: boolean
}

/**
 * Maintenance is on until an administrator unticks it. It closes the pages that are not open
 * (`maintenance.openPaths` of site.config.json): signed-in administrators (password and TOTP code) still see them
 * so that they can test them, and so do the visitors' accounts of the « Comptes de test » list.
 * The paths of `maintenance.accountPaths` (an app's API) open to any signed-in account, never to a
 * visitor without one.
 * An unticked box does not open the site while a module refuses the opening (`openToPublic`).
 * `url` is the request's own address, for a route handler (the proxy does not run on /api); a page
 * passes nothing and its path comes from the proxy's header, set from the real address. Any
 * failure fails closed: an unreadable state never opens the shop.
 */
export async function maintenanceState(
  requestHeaders: Headers,
  url?: string,
): Promise<MaintenanceState> {
  try {
    const payload = await getPayload({ config })
    // Read at most every few seconds, forgotten as soon as they are saved (site-settings-cache).
    const settings = await siteSettingsOf(payload)
    // Unticked, but a module refuses the opening now (Stripe back in test mode): closed again.
    if (openToPublic(settings.maintenance, currentOpeningRefusals(payload)))
      return { active: false, visitorBlocked: false }
    const pathname = url ? new URL(url).pathname : requestHeaders.get(PATHNAME_HEADER)
    if (openPath(pathname)) return { active: true, visitorBlocked: false }
    const cookie = requestHeaders.get('cookie')
    if (!cookie) return { active: true, visitorBlocked: true }
    // Read as same-origin to decide visibility: an administrator following an email link (cross-site
    // navigation) must still see the real site. Only what an auth strategy does on a first visit can
    // be written here (a module may create its own record, such as a visitor's `customers`
    // document); Payload's CSRF check stays in force for every state-changing call, and the public
    // commerce endpoints keep their own same-origin check.
    const { user } = await payload.auth({
      headers: new Headers({ cookie, 'sec-fetch-site': 'same-origin' }),
    })
    const through =
      openToAccount(pathname, user !== null) ||
      canSeeThroughMaintenance(user, totpDisabled()) ||
      canTestDuringMaintenance(user, testerEmails(settings.maintenanceTesters))
    return { active: true, visitorBlocked: !through }
  } catch {
    return { active: true, visitorBlocked: true }
  }
}

/** One read per page render, shared by the layout gate and the page metadata. */
export const requestMaintenance = cache(async () => maintenanceState(await headers()))

/**
 * Neutral metadata for visitors: no title, description or image of the real pages may leak.
 * `description` is the site's own maintenance text.
 */
export async function maintenanceMetadata(
  locale: Locale,
  description: string,
): Promise<Metadata | null> {
  if (!(await requestMaintenance()).visitorBlocked) return null
  const t = messages[locale]
  return {
    title: `${t.maintenanceTitle} | ${site.identity.displayName}`,
    description,
    robots: robots(false),
  }
}

/** Answer of public commerce endpoints while visitors are kept out; webhooks and health stay open. */
export function maintenanceResponse() {
  return Response.json(
    { error: 'maintenance' },
    { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '3600' } },
  )
}
