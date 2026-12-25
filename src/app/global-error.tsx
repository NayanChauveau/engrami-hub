'use client'
import { useEffect } from 'react'
import { reportClientError } from '@/core/errors/browser'

/**
 * Last resort when a root layout itself fails: no layout, no messages, no styles to rely on, so a
 * plain bilingual page. The error is reported like any other (src/core/errors/browser.ts).
 */
export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string }
  retry: () => void
}) {
  useEffect(() => {
    reportClientError(error, { digest: error.digest, boundary: 'global' })
  }, [error])
  return (
    <html lang="fr">
      <body
        style={{ fontFamily: 'system-ui, sans-serif', padding: '3rem 1.5rem', maxWidth: '36rem' }}
      >
        <h1>Une erreur est survenue</h1>
        <p>La page n’a pas pu s’afficher. Réessayez dans un instant.</p>
        <p lang="en">Something went wrong. Please try again in a moment.</p>
        <button type="button" onClick={retry}>
          Réessayer / Try again
        </button>
      </body>
    </html>
  )
}
