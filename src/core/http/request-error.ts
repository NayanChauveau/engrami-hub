import type { Logger } from 'pino'
import { site } from '../site'
import { redactPrivatePath } from './analytics'

/** Shapes of Next.js `onRequestError` arguments (instrumentation hook). */
export interface NextRequestInfo {
  path: string
  method: string
  headers: Record<string, string | string[] | undefined>
}
export interface NextErrorContext {
  routerKind: string
  routePath: string
  routeType: string
}

/**
 * Logs an error Next.js did not handle (page render, route handler, server action) as one JSON
 * line with its stack. The query string is dropped: it may carry tokens or user input; so is
 * the secret of a private page's address (its token, its key, its order reference).
 */
export function reportRequestError(
  log: Logger,
  error: unknown,
  request: NextRequestInfo,
  context: NextErrorContext,
) {
  const digest =
    error && typeof error === 'object' && 'digest' in error && typeof error.digest === 'string'
      ? error.digest
      : undefined
  log.error(
    {
      err: error,
      method: request.method,
      // B12: a private page's token or key never reaches the logs (analytics.privatePaths).
      path: redactPrivatePath(request.path.split('?')[0] ?? '', site),
      routePath: context.routePath,
      routeType: context.routeType,
      digest,
    },
    'request_failed',
  )
}
