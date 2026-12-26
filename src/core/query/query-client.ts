import { QueryClient } from '@tanstack/react-query'

/** How long a read stays fresh: what the server just rendered is not asked again at once. */
export const STALE_MS = 30_000

/**
 * The cache of the site's client islands (TanStack Query): every read goes through it, every write
 * is a mutation that refreshes the keys it changes. One per server render, one in the browser.
 * Generic, meant for the kit: nothing of the site here.
 */
export function makeQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { staleTime: STALE_MS, retry: 1 }, mutations: { retry: false } },
  })
}
