import {
  scrubBreadcrumb,
  scrubEvent,
  type ScrubbableBreadcrumb,
  type ScrubbableEvent,
} from '@packages/errors/src/scrub.ts'
import { redactPrivatePath, type PrivateConfig } from '../http/analytics'
import type { SiteConfig } from '../site'

/** The private pages the filter masks (src/core/http/analytics.ts), carried to the browser. */
export type PrivatePages = PrivateConfig

/**
 * Error tracking with Sentry (contract: the site's specification, « Suivi des erreurs »).
 * Off unless site.config.json has `errorTracking`, and only for the deployed site itself: a
 * production build serving another address (CI, a local `next start`, a preview) sends nothing.
 * The DSN is public (it only lets a client send events), so it lives in the configuration.
 *
 * Errors only: no performance tracing, no session replay, no profiling. Every event goes through
 * the same filter on the server and in the browser (packages/errors, shared with an app).
 */
export type ErrorTracking = NonNullable<SiteConfig['errorTracking']>

export interface ActiveErrorTracking {
  dsn: string
  /** Origin events are posted to, for the Content Security Policy of the public pages. */
  origin: string
  environment: string
  /** The image's release (its git commit, SENTRY_RELEASE), the one its source maps carry. */
  release?: string | undefined
  /**
   * The pages whose address carries a secret (the orders module's, `analytics.privatePaths`):
   * their secret segments never reach the tracker, whatever they look like (MES-005). Carried to
   * the browser in the page's meta tag with the rest.
   */
  privatePages?: PrivatePages | undefined
}

/** The configuration when this process is the deployed site, null otherwise. */
export function activeErrorTracking(
  config: Partial<Pick<SiteConfig, 'errorTracking'>> &
    Pick<SiteConfig, 'identity'> &
    Partial<Pick<PrivatePages, 'modules' | 'analytics'>>,
  env: {
    NODE_ENV?: string | undefined
    APP_URL?: string | undefined
    SENTRY_RELEASE?: string | undefined
  },
): ActiveErrorTracking | null {
  const tracking = config.errorTracking
  if (!tracking || env.NODE_ENV !== 'production' || !env.APP_URL) return null
  const host = URL.canParse(env.APP_URL) ? new URL(env.APP_URL).hostname : ''
  const domain = config.identity.domain
  if (host !== domain && host !== `www.${domain}`) return null
  const orders = config.modules?.orders
  const release = env.SENTRY_RELEASE?.trim()
  return {
    dsn: tracking.dsn,
    origin: new URL(tracking.dsn).origin,
    environment: 'production',
    ...(release ? { release } : {}),
    privatePages: {
      identity: { locales: config.identity.locales },
      modules: orders
        ? { orders: { trackingPath: orders.trackingPath, accessPath: orders.accessPath } }
        : {},
      analytics: { privatePaths: config.analytics?.privatePaths ?? [] },
    },
  }
}

/** Errors that say nothing about the site: browser extensions, aborted requests, robots. */
export const IGNORED_ERRORS: (string | RegExp)[] = [
  /ResizeObserver loop/,
  /^AbortError/,
  /The (?:user aborted|operation was aborted)/,
  /Load failed$/,
  /NetworkError when attempting to fetch resource/,
  /^Failed to fetch$/,
  /Non-Error promise rejection captured/,
  /NEXT_NOT_FOUND|NEXT_REDIRECT|NEXT_HTTP_ERROR_FALLBACK/,
]

export const DENIED_URLS: RegExp[] = [/^(?:chrome|moz|safari(?:-web)?)-extension:\/\//]

/** Options shared by the server and the browser SDKs. */
export function sentryOptions(tracking: ActiveErrorTracking) {
  const pages = tracking.privatePages
  const privatePath = pages ? (path: string) => redactPrivatePath(path, pages) : undefined
  return {
    dsn: tracking.dsn,
    environment: tracking.environment,
    ...(tracking.release ? { release: tracking.release } : {}),
    sendDefaultPii: false,
    // Errors only. Leaving tracesSampleRate unset keeps tracing off entirely.
    sampleRate: 1,
    maxBreadcrumbs: 30,
    ignoreErrors: IGNORED_ERRORS,
    denyUrls: DENIED_URLS,
    beforeSend: <T extends ScrubbableEvent>(event: T): T => scrubEvent(event, privatePath),
    beforeBreadcrumb: <T extends ScrubbableBreadcrumb>(crumb: T): T =>
      scrubBreadcrumb(crumb, privatePath),
  }
}
