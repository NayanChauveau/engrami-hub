'use client'

import { useSyncExternalStore } from 'react'

// Nothing to listen to: the snapshot only tells the server render from the browser's.
const subscribe = () => () => undefined

/**
 * An email address never sent whole in the server HTML, where scraping bots read it. The server
 * (and a browser without JavaScript) renders "user (at) domain" as text; once hydrated, the
 * browser joins the two parts into a mailto: link. No inline script: it is part of the bundle,
 * so the nonce CSP is unchanged.
 */
export function ObfuscatedEmail({
  user,
  domain,
  atLabel,
}: {
  user: string
  domain: string
  atLabel: string
}) {
  const hydrated = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  )
  if (!hydrated) return <span>{`${user} (${atLabel}) ${domain}`}</span>
  const address = [user, domain].join('@')
  return <a href={`mailto:${address}`}>{address}</a>
}
