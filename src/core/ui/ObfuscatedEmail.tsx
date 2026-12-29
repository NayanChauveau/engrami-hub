'use client'

import { useSyncExternalStore } from 'react'

// Nothing to listen to: only the server snapshot (false) and the browser's (true) differ.
const subscribe = () => () => undefined

/**
 * An email address that is never whole in the server HTML: the server (and a browser without
 * JavaScript) shows `user (at) domain` as plain text; once hydrated, the browser joins the parts
 * into a mailto link. Address harvesters read the server HTML. Rendered by ContactEmail, which
 * splits the address on the server so that only its two parts reach the client.
 */
export function ObfuscatedEmail({
  user,
  domain,
  at,
  className,
}: {
  user: string
  domain: string
  /** The word between the parts before hydration, in the page's language (`arobase`, `at`). */
  at: string
  className?: string | undefined
}) {
  const hydrated = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  )
  if (!hydrated) return <span className={className}>{`${user} (${at}) ${domain}`}</span>
  const address = [user, domain].join('@')
  return (
    <a className={className} href={`mailto:${address}`}>
      {address}
    </a>
  )
}
