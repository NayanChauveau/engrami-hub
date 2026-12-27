'use client'
import Link from 'next/link'
import { useState, useTransition } from 'react'
import type { Locale } from '@/core/i18n/locales'
import { Button } from '@ds/primitives/button'
import { Notice } from '@ds/primitives/feedback/Notice'
import type { FollowView } from '../application/follows'
import { deckMessages } from '../messages'
import { cataloguePath, deckPagePath } from '../paths'
import { DeckIcon } from './components/DeckIcon'
import { StatusBadge } from './components/StatusBadge'
import { formatDate, languageAutonym, languageName } from './format'
import { failureOf, type Failed, type Failure } from './results'

const focus =
  'outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'
const inlineLink = `font-medium text-brand underline-offset-2 hover:underline ${focus}`

/**
 * « Decks suivis »: one card per followed edition (icon, name, edition, author, « Retiré »
 * when withdrawn) with « Ne plus suivre », or an empty state leading to the catalogue.
 */
export function FollowsView({
  locale,
  follows,
  unfollow,
}: {
  locale: Locale
  follows: readonly FollowView[]
  unfollow: (address: string) => Promise<{ ok: true } | Failed>
}) {
  const t = deckMessages[locale].follows
  const [removed, setRemoved] = useState<string[]>([])
  const [failure, setFailure] = useState<Failure | null>(null)
  const [busy, startTransition] = useTransition()
  const visible = follows.filter((follow) => !removed.includes(follow.address))
  const stop = (address: string) => {
    startTransition(async () => {
      setFailure(null)
      try {
        const result = await unfollow(address)
        if (result.ok) setRemoved((previous) => [...previous, address])
        else setFailure(failureOf(result.error))
      } catch {
        setFailure('error')
      }
    })
  }
  const common = deckMessages[locale].common
  return (
    <>
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-bold">{t.listTitle}</h1>
        <p className="text-sm text-muted-foreground">{t.intro}</p>
      </div>
      {failure && (
        <Notice tone="error">
          {failure === 'signed_out' ? common.signedOut : common[failure]}
        </Notice>
      )}
      {visible.length === 0 ? (
        <Notice>
          {t.empty}{' '}
          <Link href={cataloguePath(locale)} className={inlineLink}>
            {t.browse}
          </Link>
        </Notice>
      ) : (
        <ul className="flex min-w-0 flex-col gap-4">
          {visible.map((follow) => {
            const withdrawn = follow.state === 'withdrawn'
            const href = `${deckPagePath(locale, follow.handle, follow.deckId)}?edition=${encodeURIComponent(follow.edition)}`
            return (
              <li
                key={follow.address}
                data-testid={`follow-${follow.deckId}-${follow.edition}`}
                className="flex min-w-0 flex-wrap items-center justify-between gap-4 rounded-[var(--radius)] bg-card p-5 text-card-foreground shadow-[var(--shadow-card)]"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <DeckIcon icon={follow.icon} name={follow.name} deckId={follow.deckId} />
                  <div className="flex min-w-0 flex-col gap-1">
                    <h2 className="font-semibold wrap-anywhere">
                      {withdrawn ? (
                        follow.name
                      ) : (
                        <Link href={href} className={`hover:text-brand ${focus}`}>
                          {follow.name}
                        </Link>
                      )}
                    </h2>
                    <p className="text-sm wrap-anywhere text-muted-foreground">
                      <span>{languageAutonym(follow.edition)}</span>
                      <span aria-hidden="true"> · </span>
                      <span className="sr-only">, </span>
                      {t.by} <span className="text-foreground">{follow.handle}</span>
                      <span aria-hidden="true"> · </span>
                      <span className="sr-only">, </span>
                      {t.followedAt}{' '}
                      <time dateTime={follow.followedAt.toISOString()}>
                        {formatDate(locale, follow.followedAt)}
                      </time>
                    </p>
                    {withdrawn && (
                      <span className="inline-flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                        <StatusBadge status="hidden" label={t.withdrawn} />
                        <span className="min-w-0 text-xs wrap-anywhere text-muted-foreground">
                          {t.withdrawnHint}
                        </span>
                      </span>
                    )}
                  </div>
                </div>
                <Button
                  size="lg"
                  type="button"
                  variant="outline"
                  disabled={busy}
                  aria-label={t.unfollowLabel(follow.name, languageName(locale, follow.edition))}
                  onClick={() => {
                    stop(follow.address)
                  }}
                >
                  {t.unfollow}
                </Button>
              </li>
            )
          })}
        </ul>
      )}
    </>
  )
}
