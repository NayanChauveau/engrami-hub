import type { CollectionSlug, Payload } from 'payload'

/**
 * What the starter purges before the opening: orders, private customer photos (files included),
 * Stripe events, order emails, rate-limit counters, and the notifications' emails and preferences.
 * A collection of a removed module
 * (scripts/remove-module.mjs) is skipped.
 */
export const STARTER_PURGED: readonly string[] = [
  'email-outbox',
  'payment-events',
  'orders',
  'customer-photos',
  'commerce-rate-limits',
  'email-sends',
  'notification-preferences',
]

/** Never purged, whatever a site asks: the administrators and Payload's own collections. */
function protectedSlug(slug: string, adminCollection: string | undefined): boolean {
  return slug === adminCollection || slug.startsWith('payload-')
}

/** The site's list, checked before anything is deleted: each name exists, once, and may go. */
function checkedSiteCollections(payload: Payload, site: readonly string[]): string[] {
  const present = new Set<string>(payload.config.collections.map(({ slug }) => slug))
  const adminCollection = payload.config.admin.user
  const problems: string[] = []
  site.forEach((slug, index) => {
    if (!present.has(slug)) problems.push(`${slug} : aucune collection de ce nom`)
    else if (protectedSlug(slug, adminCollection)) problems.push(`${slug} : jamais purgée`)
    else if (STARTER_PURGED.includes(slug)) problems.push(`${slug} : déjà purgée par le starter`)
    else if (site.indexOf(slug) !== index) problems.push(`${slug} : nommée deux fois`)
  })
  if (problems.length)
    throw new Error(
      `Collections du site à purger refusées (@slot/purge) : ${problems.join(' ; ')}.`,
    )
  return [...site]
}

/**
 * Empties the test data before the opening: the site's own collections first, in the order the
 * site gives (those that point to another first: a certificate before its order), then the
 * starter's. Content, legal pages, settings and administrators are kept. Refused while the site
 * is open to the public, so that it can never remove real customers' data. Stops at the first
 * deletion that fails; the CI takes a database dump before.
 */
export async function purgeTestData(
  payload: Payload,
  siteCollections: readonly string[],
  log: (line: string) => void,
): Promise<void> {
  const settings = await payload.findGlobal({ slug: 'site-settings', depth: 0 })
  if (settings.maintenance !== true)
    throw new Error(
      'Site ouvert au public (« Site en maintenance » décoché) : purge refusée pour ne jamais toucher à de vraies données.',
    )
  const site = checkedSiteCollections(payload, siteCollections)
  const present = new Set<string>(payload.config.collections.map(({ slug }) => slug))
  for (const slug of [...site, ...STARTER_PURGED.filter((name) => present.has(name))]) {
    const collection = slug as CollectionSlug
    const result = await payload.delete({
      collection,
      where: { id: { exists: true } },
      overrideAccess: true,
      depth: 0,
    })
    if (result.errors.length)
      throw new Error(
        `${collection} : ${String(result.errors.length)} suppression(s) impossible(s).`,
      )
    log(`${collection} : ${String(result.docs.length)} supprimé(s).`)
  }
}
