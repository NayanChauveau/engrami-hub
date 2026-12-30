'use client'
import { useEffect, useRef, type ReactNode } from 'react'
import { CheckIcon } from 'lucide-react'
import type { Locale } from '@/core/i18n/locales'
import { cn } from '@ds/primitives/utils'
import { catalogueMessages } from '../catalogue-messages'
import { CopyField } from './components/CopyField'
import type { AnkiConnectedResult } from './results'

/** The Engrami add-on's code on AnkiWeb (Tools › Add-ons › Get Add-ons…). */
export const ADDON_CODE = '33416300'
/** Anki's download page, for a visitor who has no Anki yet. */
const ANKI_DOWNLOAD_URL = 'https://apps.ankiweb.net/'
/** How often the waiting steps ask whether an Anki is connected (only while the tab is shown). */
export const CONNECTED_POLL_MS = 4000

const focus =
  'outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'
const inlineLink = `font-medium text-brand underline-offset-2 hover:underline ${focus}`

/**
 * - `preview`: a signed-out visitor sees what « Suivre » will ask, before signing in.
 * - `waiting`: signed in and following, no Anki connected yet: steps 2 and 3, the page waits for
 *   the connection (asking `check` now and then, and when the tab comes back) and calls
 *   `onConnected` once an Anki is there.
 * - `done`: the Anki just got connected: the deck installs at its next synchronisation.
 */
export type FollowStepsMode = 'preview' | 'waiting' | 'done'

/**
 * « Suivre dans Anki » in three checked steps: the account, the add-on (its code to copy) and the
 * Anki connected to the account. The deck is already followed by then, so it reaches Anki at its
 * first synchronisation without coming back to this page.
 */
export function FollowSteps({
  locale,
  mode,
  check,
  onConnected,
}: {
  locale: Locale
  mode: FollowStepsMode
  check?: () => Promise<AnkiConnectedResult>
  onConnected?: () => void
}) {
  const t = catalogueMessages[locale].deck.steps
  useConnectedPoll(mode === 'waiting' ? check : undefined, onConnected)
  const signedIn = mode !== 'preview'
  const connected = mode === 'done'
  return (
    <section
      aria-labelledby="follow-steps-title"
      data-testid="follow-steps"
      className="flex flex-col gap-3 rounded-lg border border-border p-3"
    >
      <div className="flex flex-col gap-1">
        <h3 id="follow-steps-title" className="text-sm font-semibold">
          {signedIn ? t.queuedTitle : t.title}
        </h3>
        {!signedIn && <p className="text-sm text-muted-foreground">{t.intro}</p>}
      </div>
      <ol className="flex flex-col gap-3">
        <Step number={1} title={t.account} done={signedIn} doneLabel={t.doneStep}>
          <p className="text-muted-foreground">{signedIn ? t.accountDone : t.accountHint}</p>
        </Step>
        <Step number={2} title={t.addon} done={connected} doneLabel={t.doneStep}>
          {mode === 'waiting' && (
            <div className="flex flex-col gap-2">
              <p className="text-muted-foreground">{t.addonHint}</p>
              <CopyField
                label={t.addonCode}
                value={ADDON_CODE}
                testId="addon-code"
                copy={catalogueMessages[locale].deck.copy}
                copied={t.codeCopied}
                failed={t.codeCopyFailed}
              />
              <a href={ANKI_DOWNLOAD_URL} className={`self-start ${inlineLink}`}>
                {t.noAnki} <span aria-hidden="true">→</span>
              </a>
            </div>
          )}
        </Step>
        <Step number={3} title={t.connect} done={connected} doneLabel={t.doneStep}>
          {mode === 'waiting' && (
            <div className="flex flex-col gap-2">
              <p className="text-muted-foreground">{t.connectHint}</p>
              <p role="status" className="flex items-center gap-2 text-muted-foreground">
                <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-primary" />
                {t.waiting}
              </p>
            </div>
          )}
        </Step>
      </ol>
      {connected && (
        <p role="status" className="text-sm font-medium">
          {t.done}
        </p>
      )}
    </section>
  )
}

function Step({
  number,
  title,
  done,
  doneLabel,
  children,
}: {
  number: number
  title: string
  done: boolean
  doneLabel: string
  children?: ReactNode
}) {
  return (
    <li className="flex gap-3" data-done={done ? 'true' : undefined}>
      <span
        aria-hidden="true"
        className={cn(
          'flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold',
          done
            ? 'border-primary bg-primary text-primary-foreground'
            : 'border-border text-muted-foreground',
        )}
      >
        {done ? <CheckIcon size={14} /> : number}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
        <p className="font-medium">
          {title}
          {done && <span className="sr-only"> ({doneLabel})</span>}
        </p>
        {/* Each hint is muted by itself: a control in it (Copy) keeps its own colours. */}
        {children}
      </div>
    </li>
  )
}

/**
 * Asks `check` every CONNECTED_POLL_MS while the tab is shown, and at once when it comes back (the
 * visitor returns from Anki): `onConnected` once it says yes, then nothing more. A lost session or
 * a refusal stops the asking quietly; the page still says what to do.
 */
function useConnectedPoll(
  check: (() => Promise<AnkiConnectedResult>) | undefined,
  onConnected: (() => void) | undefined,
) {
  const latest = useRef(onConnected)
  useEffect(() => {
    latest.current = onConnected
  }, [onConnected])
  useEffect(() => {
    if (!check) return
    // An object, not a `let`: the cleanup flips it while a check is on its way.
    const poll = { stopped: false, running: false }
    const stopped = () => poll.stopped
    const ask = async () => {
      if (poll.stopped || poll.running || document.visibilityState === 'hidden') return
      poll.running = true
      try {
        const result = await check()
        if (stopped()) return
        if (!result.ok) {
          poll.stopped = true
        } else if (result.connected) {
          poll.stopped = true
          latest.current?.()
        }
      } catch {
        // A network hiccup: the next tick asks again.
      } finally {
        poll.running = false
      }
    }
    const timer = window.setInterval(() => void ask(), CONNECTED_POLL_MS)
    const onVisible = () => void ask()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      poll.stopped = true
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [check])
}
