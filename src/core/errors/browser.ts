import type { ActiveErrorTracking, PrivatePages } from './tracking'

/**
 * Error tracking in the browser, for the public pages. The page carries the configuration in a
 * meta tag (src/core/ui/ErrorTrackingMeta.tsx, present only when tracking is on). Nothing is
 * downloaded while all goes well: the Sentry SDK is loaded on the first error, then reused.
 * Errors come from three places: the error pages (error.tsx, global-error.tsx), uncaught errors
 * and unhandled rejections (src/instrumentation-client.ts), and forms that call reportClientError
 * when a request fails in an unexpected way.
 */
export const META_NAME = 'error-tracking'

type Browser = Pick<Window, 'addEventListener'> & { document: Pick<Document, 'querySelector'> }

export function readConfig(doc: Pick<Document, 'querySelector'>): ActiveErrorTracking | null {
  const content = doc.querySelector(`meta[name="${META_NAME}"]`)?.getAttribute('content')
  if (!content) return null
  try {
    const parsed = JSON.parse(content) as Partial<ActiveErrorTracking>
    if (typeof parsed.dsn !== 'string' || typeof parsed.environment !== 'string') return null
    const pages = readPrivatePages(parsed.privatePages)
    return {
      dsn: parsed.dsn,
      origin: new URL(parsed.dsn).origin,
      environment: parsed.environment,
      ...(typeof parsed.release === 'string' ? { release: parsed.release } : {}),
      ...(pages ? { privatePages: pages } : {}),
    }
  } catch {
    return null
  }
}

const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')

/** The private pages of the meta tag, or undefined when they are missing or malformed. */
function readPrivatePages(value: unknown): PrivatePages | undefined {
  const pages = value as Partial<PrivatePages> | null | undefined
  const locales = pages?.identity?.locales
  const privatePaths = pages?.analytics?.privatePaths ?? []
  const orders = pages?.modules?.orders
  if (!strings(locales) || !strings(privatePaths)) return undefined
  const ordersOk =
    orders === undefined ||
    (typeof orders.trackingPath === 'string' && typeof orders.accessPath === 'string')
  if (!ordersOk) return undefined
  return {
    identity: { locales },
    modules: orders
      ? { orders: { trackingPath: orders.trackingPath, accessPath: orders.accessPath } }
      : {},
    analytics: { privatePaths },
  }
}

type Capture = (error: unknown, context?: Record<string, unknown>) => void

let loading: Promise<Capture | null> | null = null

async function load(config: ActiveErrorTracking): Promise<Capture> {
  const [Sentry, { sentryOptions }] = await Promise.all([
    import('@sentry/nextjs'),
    import('./tracking'),
  ])
  Sentry.init({
    ...sentryOptions(config),
    // Only what errors need: the listeners are ours (installClientErrorTracking), no tracing.
    defaultIntegrations: false,
    integrations: [Sentry.dedupeIntegration(), Sentry.linkedErrorsIntegration()],
  })
  return (error, context) => {
    Sentry.withScope((scope) => {
      if (context) {
        const { chemin, operation, ...rest } = context
        if (typeof chemin === 'string') scope.setTag('chemin', chemin)
        if (typeof operation === 'string') scope.setTag('operation', operation)
        scope.setExtras(rest)
      }
      scope.setTag('page', location.pathname.split('/').slice(0, 3).join('/'))
      Sentry.captureException(error)
    })
  }
}

/**
 * Reports an error from the browser. Never throws and never blocks: a blocked script or an
 * unreachable tracker only loses the report. Context fields follow the server's (chemin,
 * operation, references); they go through the same filter.
 */
export function reportClientError(error: unknown, context?: Record<string, unknown>): void {
  if (typeof document === 'undefined') return
  const config = readConfig(document)
  if (!config) return
  loading ??= load(config).catch(() => null)
  void loading.then((capture) => capture?.(error, context)).catch(() => undefined)
}

/** Uncaught errors and unhandled rejections of the page. */
export function installClientErrorTracking(browser: Browser = window): void {
  if (!readConfig(browser.document)) return
  browser.addEventListener('error', (event) => {
    if (event.error) reportClientError(event.error)
  })
  browser.addEventListener('unhandledrejection', (event) => {
    reportClientError(event.reason)
  })
}

/** Test hook: forget the loaded SDK. */
export function resetClientErrorTracking(): void {
  loading = null
}
