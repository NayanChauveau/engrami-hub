/**
 * The contract between a site and its clients (its app first): each route of its API described
 * once, its input and its output as Zod schemas, read by both sides. The site answers it
 * (src/core/http/contract.ts: the input checked, the output typed and, outside production,
 * checked); a client calls it (`callRoute`: the request built from the route, the answer typed
 * and checked). The schemas describe the JSON on the wire: dates travel as ISO text.
 *
 * Plain TypeScript and Zod, nothing of Next.js nor React Native: the site reads it under
 * `@packages/contract`, an app imports it as sources. The kit's: a site writes its own routes in
 * its own shared package, with `route()`.
 */
import type { z } from 'zod'

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

/** A route of the site's API. `path` may hold parameters, written `:name`. */
export interface Route<Input extends z.ZodType = z.ZodType, Output extends z.ZodType = z.ZodType> {
  readonly method: Method
  readonly path: string
  /** What the route reads: the query string for GET and DELETE, the JSON body otherwise. */
  readonly input: Input
  /** What it answers with a 2xx status, as JSON. */
  readonly output: Output
}

export type InputOf<R extends Route> = z.input<R['input']>
export type OutputOf<R extends Route> = z.output<R['output']>

/** Describes a route: its method, its path, its input and its output. */
export function route<Input extends z.ZodType, Output extends z.ZodType>(definition: {
  method: Method
  path: string
  input: Input
  output: Output
}): Route<Input, Output> {
  if (!definition.path.startsWith('/api/'))
    throw new Error(`Route ${definition.path} : le chemin commence par /api/.`)
  return Object.freeze({ ...definition })
}

/** Whether the route reads its input from the query string (no body). */
export const readsQuery = (route: Route) => route.method === 'GET' || route.method === 'DELETE'

/**
 * The route's path with its parameters filled, each encoded. A missing parameter throws: a call
 * never leaves with `:id` in its URL.
 */
export const pathOf = (route: Route, params: Record<string, string | number> = {}): string =>
  filled(route.path, params)

function filled(path: string, params: Record<string, string | number>): string {
  return path.replace(/:([A-Za-z_]\w*)/g, (_, name: string) => {
    const value = params[name]
    if (value === undefined) throw new Error(`Route ${path} : paramètre ${name} absent.`)
    return encodeURIComponent(String(value))
  })
}

/** The query string of a GET or DELETE input: its defined values, arrays repeated, sorted. */
export function queryOf(input: unknown): string {
  if (input === undefined || input === null) return ''
  if (typeof input !== 'object') throw new Error('Une entrée en paramètres est un objet.')
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(input).sort(([a], [b]) => a.localeCompare(b))) {
    if (value === undefined || value === null) continue
    for (const item of Array.isArray(value) ? value : [value]) search.append(key, String(item))
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}

/**
 * A family of reads, for a write to refresh them all: the segments of a path, its parameters
 * filled (`familyOf('/api/sales')` → `['api', 'sales']`; `familyOf('/api/exhibitions/:id/sales',
 * { id: 7 })` → `['api', 'exhibitions', '7', 'sales']`). Every key of a read below that path
 * starts with it, so TanStack Query refreshes them by this prefix.
 */
export const familyOf = (
  path: string,
  params: Record<string, string | number> = {},
): readonly string[] =>
  filled(path, params)
    .split('/')
    .filter(Boolean)
    .map(decodeURIComponent)

/**
 * The cache key of a read, the same on both sides (TanStack Query): the segments of its path,
 * its parameters filled, then its input. Never written by hand; its family is a prefix of it.
 */
export const queryKeyOf = (
  route: Route,
  input?: unknown,
  params: Record<string, string | number> = {},
): readonly unknown[] => [...familyOf(route.path, params), input ?? {}]

/** A route answered something else than its contract: not a 2xx, or a body its schema refuses. */
export class ContractError extends Error {
  constructor(
    readonly route: Route,
    readonly status: number,
    readonly body: unknown,
    readonly issues: readonly z.core.$ZodIssue[] = [],
  ) {
    super(
      issues.length
        ? `${route.method} ${route.path} : réponse hors contrat (${issues.map((issue) => issue.path.join('.') || '(racine)').join(', ')}).`
        : `${route.method} ${route.path} : statut ${status}.`,
    )
    this.name = 'ContractError'
  }
}

export interface CallOptions {
  /** The site's address, without a trailing slash (`https://example.com`). */
  baseURL: string
  /** The `fetch` to use: the app's own, with its headers, its session and its errors. */
  fetch: (url: string, init: RequestInit) => Promise<Response>
  params?: Record<string, string | number>
  headers?: Record<string, string>
  /**
   * Told of a 2xx body outside the contract (the error tracking), before it throws. A field the
   * site adds never drifts (the schemas set it aside): what drifts lacks a field or has the wrong
   * type, and a screen would break on it.
   */
  onDrift?: (error: ContractError) => void
}

/**
 * Calls a route: the request built from it, the 2xx answer checked against its output. Any other
 * status throws a ContractError holding the body, for the caller to tell (a 404, a refusal). A
 * 2xx body outside the contract is told to `onDrift`, then throws a ContractError holding its
 * issues: the caller tells it like a lost connection, never passes it on.
 */
export async function callRoute<R extends Route>(
  route: R,
  input: InputOf<R>,
  options: CallOptions,
): Promise<OutputOf<R>> {
  const query = readsQuery(route)
  const sent = route.input.parse(input)
  const response = await options.fetch(
    `${options.baseURL}${pathOf(route, options.params)}${query ? queryOf(sent) : ''}`,
    {
      method: route.method,
      headers: {
        Accept: 'application/json',
        ...(query ? {} : { 'Content-Type': 'application/json' }),
        ...options.headers,
      },
      ...(query ? {} : { body: JSON.stringify(sent) }),
    },
  )
  const body: unknown = await response.json().catch(() => null)
  if (response.status < 200 || response.status > 299)
    throw new ContractError(route, response.status, body)
  const parsed = route.output.safeParse(body)
  if (parsed.success) return parsed.data as OutputOf<R>
  const drift = new ContractError(route, response.status, body, parsed.error.issues)
  options.onDrift?.(drift)
  throw drift
}
