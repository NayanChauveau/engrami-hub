import type { NextErrorContext, NextRequestInfo } from './core/http/request-error'

/**
 * Next.js instrumentation. At start, error tracking is switched on when this is the deployed site
 * (src/core/errors/tracking.ts): Sentry then receives every error line of the log, uncaught
 * exceptions and unhandled rejections. With JOBS_AUTORUN=true, the job queues start too, through
 * the site's own health check once the server listens (src/core/payload/job-autorun.ts), without
 * holding the server's start. Nothing here loads Payload: Next.js traces these imports apart from
 * the routes', and Payload's configuration would bring drizzle-kit and esbuild into the web image
 * (tests/server-trace.check.ts).
 */
export async function register() {
  if (process.env['NEXT_RUNTIME'] !== 'nodejs') return
  if (process.env['JOBS_AUTORUN'] === 'true')
    void import('./core/payload/job-autorun').then(({ startSiteJobRunner }) => startSiteJobRunner())
  const [{ activeErrorTracking, sentryOptions }, { sentrySink, setErrorSink }, { site }] =
    await Promise.all([
      import('./core/errors/tracking'),
      import('./core/errors/sink'),
      import('./core/site'),
    ])
  const tracking = activeErrorTracking(site, process.env)
  if (!tracking) return
  const Sentry = await import('@sentry/nextjs')
  Sentry.init(sentryOptions(tracking))
  setErrorSink(sentrySink(Sentry))
}

/** Every unhandled request error becomes one JSON log line with its stack (and so a report). */
export async function onRequestError(
  error: unknown,
  request: NextRequestInfo,
  context: NextErrorContext,
) {
  if (process.env['NEXT_RUNTIME'] !== 'nodejs') return
  const [{ reportRequestError }, { logger }] = await Promise.all([
    import('./core/http/request-error'),
    import('./core/logger'),
  ])
  reportRequestError(logger, error, request, context)
}
