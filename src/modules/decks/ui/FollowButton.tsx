'use client'
import Link from 'next/link'
import { useState, useTransition } from 'react'
import { CheckIcon } from 'lucide-react'
import type { Locale } from '@/core/i18n/locales'
import { Button, buttonVariants } from '@ds/primitives/button'
import { Notice } from '@ds/primitives/feedback/Notice'
import { catalogueMessages } from '../catalogue-messages'
import { deckMessages } from '../messages'
import { connectAnkiGuidePath } from '../paths'
import { failureOf, type Failed, type Failure } from './results'

const focus = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'
const inlineLink = `font-medium text-brand underline-offset-2 hover:underline ${focus}`

/** Where the follow button stands for the edition shown: signed out, or (not) following it. */
export type FollowStatus =
  | { kind: 'signed_out'; signInHref: string }
  | {
      kind: 'signed_in'
      following: boolean
      /** At least one Anki is connected to the account (else a followed deck has nowhere to go). */
      hasDevice: boolean
      follow: (address: string) => Promise<{ ok: true } | Failed>
      unfollow: (address: string) => Promise<{ ok: true } | Failed>
    }

/**
 * « Suivre dans Anki » for one edition of a deck page: the button (or « Suivi ✓ · Ne plus suivre »)
 * for a signed-in visitor, a sign-in link that comes back to this edition otherwise, then the help
 * line and « Connecter Anki ».
 */
export function FollowButton({
  locale,
  address,
  status,
}: {
  locale: Locale
  address: string
  status: FollowStatus
}) {
  const t = catalogueMessages[locale].deck
  const [following, setFollowing] = useState(status.kind === 'signed_in' && status.following)
  const [failure, setFailure] = useState<Failure | null>(null)
  const [busy, startTransition] = useTransition()
  const run = (action: (address: string) => Promise<{ ok: true } | Failed>, next: boolean) => {
    startTransition(async () => {
      setFailure(null)
      try {
        const result = await action(address)
        if (!result.ok) {
          setFailure(failureOf(result.error))
          return
        }
        // The action refreshes the page itself (`refresh()` of next/cache).
        setFollowing(next)
      } catch {
        setFailure('error')
      }
    })
  }
  const common = deckMessages[locale].common
  return (
    <div className="flex flex-col gap-2">
      {status.kind === 'signed_out' ? (
        <Link href={status.signInHref} className={`${buttonVariants()} self-start`}>
          {t.followSignIn}
        </Link>
      ) : following ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand">
            <CheckIcon aria-hidden="true" size={16} />
            {t.following}
          </p>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => {
              run(status.unfollow, false)
            }}
          >
            {busy ? common.busy : t.unfollow}
          </Button>
        </div>
      ) : (
        <Button
          type="button"
          className="self-start"
          disabled={busy}
          onClick={() => {
            run(status.follow, true)
          }}
        >
          {busy ? common.busy : t.follow}
        </Button>
      )}
      {status.kind === 'signed_in' && following && !status.hasDevice && (
        <Notice>
          {t.noDevice}{' '}
          <a href={connectAnkiGuidePath(locale)} className={inlineLink}>
            {t.connectAnki}
          </a>
        </Notice>
      )}
      {failure && (
        <Notice tone="error">
          {failure === 'signed_out' ? common.signedOut : common[failure]}
        </Notice>
      )}
      <p className="text-sm text-muted-foreground">
        {t.followAuto}{' '}
        <a href={connectAnkiGuidePath(locale)} className={inlineLink}>
          {t.connectAnki}
        </a>
      </p>
    </div>
  )
}
