'use client'
import {
  HydrationBoundary,
  QueryClientProvider,
  type DehydratedState,
  type QueryClient,
} from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { makeQueryClient } from './query-client'

let browserClient: QueryClient | undefined

/** One cache in the browser for every island; a fresh one for each server render. */
function queryClient() {
  if (typeof window === 'undefined') return makeQueryClient()
  browserClient ??= makeQueryClient()
  return browserClient
}

/**
 * Around a client island that reads or writes data (a page's block, an administration panel): the
 * cache, and what the server already read (`state`, from `dehydrate`), so the island shows it at
 * once and asks again with the same key. Generic, meant for the kit: nothing of the site here.
 */
export function QueryIsland({ state, children }: { state?: DehydratedState; children: ReactNode }) {
  const [client] = useState(queryClient)
  return (
    <QueryClientProvider client={client}>
      {state ? <HydrationBoundary state={state}>{children}</HydrationBoundary> : children}
    </QueryClientProvider>
  )
}
