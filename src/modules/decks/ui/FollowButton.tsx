'use client'
import Link from 'next/link'
import { useEffect, useOptimistic, useRef, useState, useTransition } from 'react'
import { CheckIcon } from 'lucide-react'
import type { Locale } from '@/core/i18n/locales'
import { Button, buttonVariants } from '@ds/primitives/button'
import { cn } from '@ds/primitives/utils'
import { Notice } from '@ds/primitives/feedback/Notice'
import { catalogueMessages } from '../catalogue-messages'
import { deckMessages } from '../messages'
import { connectAnkiGuidePath, FOLLOW_ON_ARRIVAL } from '../paths'
import { FollowSteps } from './FollowSteps'
import { journeyEvent, trackJourney } from './journey'
import { failureOf, type AnkiConnectedResult, type Failed, type Failure } from './results'

const focus =
  'outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'
const inlineLink = `font-medium text-brand underline-offset-2 hover:underline ${focus}`

/** Where the follow button stands for the edition shown: signed out, or (not) following it. */
export type FollowStatus =
  | { kind: 'signed_out'; signInHref: string }
  | {
      kind: 'signed_in'
      following: boolean
      /** At least one Anki is connected to the account (else a followed deck has nowhere to go). */
      hasDevice: boolean
      /** Back from « Se connecter pour suivre » (`?suivre=1`): follow the edition at once. */
      followOnArrival?: boolean
      /** Whether an Anki is connected yet (the steps ask it while they wait for one). */
      ankiConnected: () => Promise<AnkiConnectedResult>
      follow: (address: string) => Promise<{ ok: true } | Failed>
      unfollow: (address: string) => Promise<{ ok: true } | Failed>
    }

/**
 * « Suivre dans Anki » for one edition of a deck page: the button (or « Suivi ✓ · Ne plus suivre »)
 * for a signed-in visitor, a sign-in link that comes back to this edition otherwise, then the help
 * line and « Connecter Anki ».
 *
 * One guided flow for a first deck: signed out, the three steps ahead are shown under the sign-in
 * link, which comes back with `?suivre=1` and follows the edition on arrival. Following with no Anki
 * connected shows the two steps left (the add-on and its code, connecting Anki) and waits for the
 * connection: the deck is already followed, so it reaches Anki at its first synchronisation.
 *
 * Following is an idempotent toggle, so it is optimistic: the button changes at once, and goes back
 * to what it was, with the reason, if the server refuses. The focus stays on the button that
 * replaces the one clicked.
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
  // What the server confirmed; `following` is what the button shows meanwhile.
  const [confirmed, setConfirmed] = useState(status.kind === 'signed_in' && status.following)
  const [following, showFollowing] = useOptimistic(confirmed)
  const [failure, setFailure] = useState<Failure | null>(null)
  const [, startTransition] = useTransition()
  const followButton = useRef<HTMLButtonElement>(null)
  const unfollowButton = useRef<HTMLButtonElement>(null)
  const keepFocus = useRef(false)
  // An Anki got connected while the steps were shown: they stay, all checked, with what comes next.
  const [connectedNow, setConnectedNow] = useState(false)

  // The clicked button gives way to the other one (or comes back on a refusal): it takes the focus.
  useEffect(() => {
    if (!keepFocus.current) return
    ;(following ? unfollowButton : followButton).current?.focus()
  }, [following])

  const run = (
    action: (address: string) => Promise<{ ok: true } | Failed>,
    next: boolean,
    moveFocus = true,
    settled?: () => void,
  ) => {
    keepFocus.current = moveFocus
    setFailure(null)
    startTransition(async () => {
      showFollowing(next)
      try {
        const result = await action(address)
        if (!result.ok) {
          setFailure(failureOf(result.error))
          return
        }
        if (next) trackJourney(journeyEvent.followed)
        // The action refreshes the page itself (`refresh()` of next/cache).
        startTransition(() => {
          setConfirmed(next)
        })
      } catch {
        setFailure('error')
      } finally {
        settled?.()
      }
    })
  }
  // Back from signing in to follow: follow once, without moving the focus, then drop `?suivre=1`
  // from the address so that a reload (after « Ne plus suivre », say) or a shared link does not
  // follow again. After the action: its refresh would bring the old address back.
  const arrived = useRef(false)
  useEffect(() => {
    if (status.kind !== 'signed_in' || !status.followOnArrival) return
    const { follow } = status
    // Right after the first render, once (a second mount in development cancels the first timer).
    const timer = window.setTimeout(() => {
      if (arrived.current) return
      arrived.current = true
      const forget = () => {
        const url = new URL(window.location.href)
        url.searchParams.delete(FOLLOW_ON_ARRIVAL)
        window.history.replaceState(null, '', url)
      }
      if (confirmed) forget()
      else run(follow, true, false, forget)
    }, 0)
    return () => {
      window.clearTimeout(timer)
    }
    // Once, on arrival: `run` and `confirmed` change afterwards on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const steps =
    status.kind === 'signed_in' && following && (!status.hasDevice || connectedNow)
      ? connectedNow || status.hasDevice
        ? ('done' as const)
        : ('waiting' as const)
      : null
  const common = deckMessages[locale].common
  return (
    <div className="flex flex-col gap-2">
      {status.kind === 'signed_out' ? (
        <Link
          href={status.signInHref}
          data-umami-event={journeyEvent.followClick}
          className={`${cn(buttonVariants({ size: 'lg' }))} self-start`}
        >
          {t.followSignIn}
        </Link>
      ) : following ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand">
            <CheckIcon aria-hidden="true" size={16} />
            {t.following}
          </p>
          <Button
            size="lg"
            ref={unfollowButton}
            type="button"
            variant="outline"
            onClick={() => {
              run(status.unfollow, false)
            }}
          >
            {t.unfollow}
          </Button>
        </div>
      ) : (
        <Button
          size="lg"
          ref={followButton}
          type="button"
          data-umami-event={journeyEvent.followClick}
          className="self-start"
          onClick={() => {
            run(status.follow, true)
          }}
        >
          {t.follow}
        </Button>
      )}
      {status.kind === 'signed_out' && <FollowSteps locale={locale} mode="preview" />}
      {status.kind === 'signed_in' && steps && (
        <FollowSteps
          locale={locale}
          mode={steps}
          check={status.ankiConnected}
          onConnected={() => {
            setConnectedNow(true)
          }}
        />
      )}
      {failure && (
        <Notice tone="error">
          {failure === 'signed_out' ? common.signedOut : common[failure]}
        </Notice>
      )}
      <p className="text-sm text-muted-foreground">
        {status.kind === 'signed_in' && steps === null ? `${t.followAuto} ` : ''}
        <a href={connectAnkiGuidePath(locale)} className={inlineLink}>
          {t.connectAnki}
        </a>
      </p>
    </div>
  )
}
