/**
 * The bridge between the log and the error tracker. Every `error` or `fatal` line of the shared
 * logger (src/core/logger.ts: the site's code and Payload) is also handed to the sink, which the
 * server instrumentation sets when error tracking is on (src/instrumentation.ts). Writing an
 * error to the log is therefore enough for it to reach Sentry, with the line's fields as context.
 *
 * Fields worth filtering on become tags: `chemin` (`argent` on every money path) and `operation`.
 * Everything else goes as extra data, cleaned by the shared filter before it leaves.
 */
export interface LoggedError {
  level: 'error' | 'fatal'
  message: string
  /** The error the line carries (`err` or `error` field, or the logged Error itself), if any. */
  error: Error | null
  fields: Record<string, unknown>
}

export type ErrorSink = (report: LoggedError) => void

let sink: ErrorSink | null = null

export function setErrorSink(next: ErrorSink | null): void {
  sink = next
}

const PINO_ERROR = 50
const PINO_FATAL = 60

/** Reads pino's logMethod arguments: `(obj, msg?, ...)`, `(err, msg?)` or `(msg, ...)`. */
export function loggedError(level: number, args: unknown[]): LoggedError | null {
  if (level < PINO_ERROR) return null
  const [first, second] = args
  const asError = (value: unknown) => (value instanceof Error ? value : null)
  const fields =
    first && typeof first === 'object' && !(first instanceof Error)
      ? (first as Record<string, unknown>)
      : {}
  const error = asError(first) ?? asError(fields['err']) ?? asError(fields['error'])
  const message =
    typeof first === 'string'
      ? first
      : typeof second === 'string'
        ? second
        : (error?.message ?? 'error')
  return { level: level >= PINO_FATAL ? 'fatal' : 'error', message, error, fields }
}

/** Called by the logger's hook. Never throws: a failing tracker must not break the log. */
export function forwardLogged(level: number, args: unknown[]): void {
  if (!sink) return
  try {
    const report = loggedError(level, args)
    if (report) sink(report)
  } catch {
    // The line itself is still written by pino; Grafana keeps it.
  }
}

/** The part of the Sentry SDK the sink uses (structural, so tests can pass a fake). */
export interface SentryLike {
  withScope(callback: (scope: ScopeLike) => void): void
  captureException(error: unknown): unknown
  captureMessage(message: string): unknown
}
export interface ScopeLike {
  setLevel(level: 'error' | 'fatal'): unknown
  setTag(key: string, value: string): unknown
  setExtras(extras: Record<string, unknown>): unknown
  setExtra(key: string, value: unknown): unknown
}

const TAGS = ['chemin', 'operation'] as const

export function sentrySink(sentry: SentryLike): ErrorSink {
  return ({ level, message, error, fields }) => {
    sentry.withScope((scope) => {
      scope.setLevel(level)
      const { err: _err, error: _error, ...rest } = fields
      for (const tag of TAGS) {
        const value = rest[tag]
        if (typeof value === 'string' && value) scope.setTag(tag, value)
      }
      scope.setExtras(rest)
      if (error) {
        scope.setExtra('log', message)
        sentry.captureException(error)
      } else {
        sentry.captureMessage(message)
      }
    })
  }
}
