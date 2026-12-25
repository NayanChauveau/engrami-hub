import { getPayload } from 'payload'
import { siteCollections } from '@slot/purge'
import { purgeTestData } from '@/core/payload/purge-test-data'
import config from '../payload.config'

/**
 * CI-only purge of the test data before the opening (src/core/payload/purge-test-data.ts): the
 * site's own collections of `@slot/purge`, then the starter's orders, private customer photos
 * (files included), Stripe events, order emails and rate-limit counters. Content, legal pages,
 * settings and administrator accounts are kept. Refused while the site is open to the public.
 */
const payload = await getPayload({ config })
try {
  await purgeTestData(payload, siteCollections, (line) => {
    console.log(line)
  })
  console.log('Purge terminée. Contenus, réglages, pages légales et administrateurs conservés.')
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Purge impossible.')
  process.exitCode = 1
} finally {
  await payload.destroy()
}
