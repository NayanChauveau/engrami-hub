/**
 * Default of the `@slot/purge` slot: the site's own collections emptied by the test-data purge
 * (src/scripts/purge-test-data-ci.ts, workflow "Purge test data"), before the starter's orders,
 * photos, Stripe events, order emails and counters. The starter has none. A site that must start
 * empty (accounts, its own records) lists them in src/site/slots/purge.ts, exporting
 * `siteCollections`, those that point to another first (a certificate before what it certifies).
 * The administrators and Payload's own collections are always refused.
 */
export const siteCollections: readonly string[] = []
