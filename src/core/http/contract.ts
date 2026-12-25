import '@/core/zod'
import type { z } from 'zod'
import { readsQuery, type Route } from '@packages/contract/src/index.ts'
import { logger } from '@/core/logger'
import { RequestError, boundedBody, privateHeaders } from './request-guards'

/**
 * A route of the contract (packages/contract), answered by the site: its input read and checked
 * (query string for GET and DELETE, JSON body otherwise), its output typed at compile time and,
 * outside production, checked against its schema. A module's HTTP adapter writes
 * `export const GET = answerRoute(maRoute, async ({ input }) => ({ body: … }))`; the guards that
 * are the module's own (session, origin, rights, limits) stay in the handler.
 */

/** What a handler answers: its body, as its route's output describes it, and its status. */
export interface Answer<R extends Route> {
  status?: number
  body: z.input<R['output']>
  headers?: Record<string, string>
}

export interface Received<R extends Route> {
  input: z.output<R['input']>
  request: Request
  params: Record<string, string>
}

export interface AnswerOptions {
  /** The largest JSON body read, in bytes (64 kB by default). */
  maxBody?: number
  /** Checks the output against its schema: outside production by default. */
  checkOutput?: boolean
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { ...privateHeaders, ...headers } })

/** The query string as an object: a key given twice becomes an array. */
function queryInput(request: Request): Record<string, string | string[]> {
  const input: Record<string, string | string[]> = {}
  for (const [key, value] of new URL(request.url).searchParams) {
    const known = input[key]
    input[key] = known === undefined ? value : [...(Array.isArray(known) ? known : [known]), value]
  }
  return input
}

async function bodyInput(request: Request, max: number): Promise<unknown> {
  const raw = await boundedBody(request, max)
  if (raw.length === 0) return {}
  try {
    return JSON.parse(raw.toString('utf8')) as unknown
  } catch {
    throw new RequestError('invalid_request')
  }
}

/** The route handler of Next.js for `route`. A Response returned by the handler goes as it is. */
export function answerRoute<R extends Route>(
  route: R,
  handler: (received: Received<R>) => Promise<Answer<R> | Response>,
  options: AnswerOptions = {},
) {
  const maxBody = options.maxBody ?? 64 * 1024
  const checkOutput = options.checkOutput ?? process.env.NODE_ENV !== 'production'
  return async (
    request: Request,
    context: { params?: Promise<Record<string, string>> } = {},
  ): Promise<Response> => {
    let raw: unknown
    try {
      raw = readsQuery(route) ? queryInput(request) : await bodyInput(request, maxBody)
    } catch (error) {
      if (error instanceof RequestError)
        return json(error.code === 'too_large' ? 413 : 400, { error: error.code })
      throw error
    }
    const input = route.input.safeParse(raw)
    if (!input.success)
      return json(400, {
        error: 'invalid_input',
        issues: input.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      })
    const params = (await context.params) ?? {}
    // Parsed by the route's own schema: its output type, which Zod cannot name for a generic route.
    const answer = await handler({ input: input.data as z.output<R['input']>, request, params })
    if (answer instanceof Response) return answer
    const status = answer.status ?? 200
    if (checkOutput && status >= 200 && status <= 299) {
      const output = route.output.safeParse(answer.body)
      if (!output.success) {
        logger.error(
          { route: `${route.method} ${route.path}`, issues: output.error.issues },
          'Réponse hors contrat',
        )
        return json(500, { error: 'contract' })
      }
    }
    return json(status, answer.body, answer.headers)
  }
}
