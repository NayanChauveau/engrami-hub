'use client'
import { useEffect } from 'react'
import { useParams } from 'next/navigation'
import { reportClientError } from '@/core/errors/browser'
import { Button } from '@/site/ui/primitives/button'
import { messages } from '@/site/messages'
import { useSiteIdentity } from '@/core/ui/site-identity'
import { ErrorFrame } from '@slot/ErrorFrame'
export default function ErrorPage({
  error,
  retry,
}: {
  error: Error & { digest?: string }
  retry: () => void
}) {
  const { locale } = useParams<{ locale: string }>()
  const language = locale === 'en' ? 'en' : 'fr'
  const t = messages[language]
  const { displayName } = useSiteIdentity()
  // The server half of a render error is already logged (and reported) with the same digest.
  useEffect(() => {
    reportClientError(error, { digest: error.digest })
  }, [error])
  return (
    <ErrorFrame
      locale={language}
      parts={{
        siteName: displayName,
        title: t.errorTitle,
        text: t.errorText,
        retry: { label: t.retry, onRetry: retry },
      }}
    >
      <p className="eyebrow">{displayName}</p>
      <h1>{t.errorTitle}</h1>
      <p>{t.errorText}</p>
      <Button type="button" variant="outline" onClick={retry}>
        {t.retry}
      </Button>
    </ErrorFrame>
  )
}
