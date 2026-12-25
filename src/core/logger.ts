import pino, { type DestinationStream, type Logger } from 'pino'
import { site } from '@/core/site'
import { forwardLogged } from '@/core/errors/sink'
import { scrubText } from '@packages/errors/src/scrub.ts'

/**
 * One JSON line per event on stdout, read by Grafana (Alloy parses `level`):
 * {"level":"error","time":"…","service":"<site.app.logService>","msg":"…","err":{"type","message","stack"},…}
 * Errors go under `err` so pino keeps their full stack. Used by Payload and by the app code.
 * Every `error` and `fatal` line is also handed to the error tracker when it is on
 * (src/core/errors/sink.ts): logging an error is enough for it to be reported.
 */
export function createLogger(destination?: DestinationStream): Logger {
  return pino(
    {
      level: process.env['LOG_LEVEL'] || 'info',
      base: { service: site.app.logService },
      timestamp: pino.stdTimeFunctions.isoTime,
      formatters: { level: (label) => ({ level: label }) },
      // An error's own text can quote a person (a refused recipient, a provider's message):
      // the log Grafana keeps gets it through the error tracker's filter too.
      serializers: { err: cleanError },
      hooks: {
        logMethod(args, method, level) {
          forwardLogged(level, args)
          method.apply(this, args)
        },
      },
    },
    destination,
  )
}

function cleanError(error: unknown): unknown {
  const serialized: unknown = pino.stdSerializers.err(error as Error)
  if (!serialized || typeof serialized !== 'object') return serialized
  const fields = serialized as Record<string, unknown>
  for (const key of ['message', 'stack'])
    if (typeof fields[key] === 'string') fields[key] = scrubText(fields[key])
  return fields
}

export const logger = createLogger()
