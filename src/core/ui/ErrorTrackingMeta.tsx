import { META_NAME } from '@/core/errors/browser'
import { activeErrorTracking } from '@/core/errors/tracking'
import { site } from '@/core/site'

/**
 * Hands the browser the error tracker's public configuration (src/core/errors/browser.ts), on
 * the public pages only, and only when this is the deployed site with tracking on.
 */
export function ErrorTrackingMeta() {
  const tracking = activeErrorTracking(site, process.env)
  if (!tracking) return null
  const content = JSON.stringify({
    dsn: tracking.dsn,
    environment: tracking.environment,
    release: tracking.release,
    privatePages: tracking.privatePages,
  })
  return <meta name={META_NAME} content={content} />
}
