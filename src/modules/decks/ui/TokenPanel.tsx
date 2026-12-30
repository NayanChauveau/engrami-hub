'use client'
import { useEffect, useRef, useState } from 'react'
import type { Locale } from '@/core/i18n/locales'
import { Button } from '@ds/primitives/button'
import { Notice } from '@ds/primitives/feedback/Notice'
import { deckMessages, failureText } from '../messages'
import {
  failureOf,
  type Failed,
  type Failure,
  type RevokeResult,
  type TokenResult,
} from './results'
import { TokenDialog } from './TokenDialog'

/** Whether the deck has a token: none yet, one that works, or one revoked. */
export type TokenState = 'none' | 'active' | 'revoked'

type Step = 'idle' | 'regenerate' | 'revoke'
type Outcome = 'revoked' | Failure | null

/**
 * « Publier hors de GitHub »: the deck's token, for the CLI or another CI. Without one (a new deck,
 * or after a revocation), « Créer un jeton » makes one at once (nothing stops working). With one,
 * regenerating and revoking are confirmed first: either stops the token in use. A new token is
 * shown once, in a dialog. Once the deck published verified from GitHub, an active token comes
 * with the hint that it can go.
 */
export function TokenPanel({
  locale,
  deckId,
  state: initial,
  lastUsed = null,
  verifiedPublish = false,
  regenerate,
  revoke,
}: {
  locale: Locale
  deckId: string
  state: TokenState
  /** The token's last use, as a sentence (shown while it is active). */
  lastUsed?: string | null | undefined
  /** Whether the deck has published verified from GitHub (the hint to revoke the token). */
  verifiedPublish?: boolean | undefined
  regenerate: (deckId: string) => Promise<TokenResult>
  revoke: (deckId: string) => Promise<RevokeResult>
}) {
  const messages = deckMessages[locale]
  const t = messages.token
  const [state, setState] = useState<TokenState>(initial)
  const [step, setStep] = useState<Step>('idle')
  const [busy, setBusy] = useState(false)
  const [token, setToken] = useState<string | null>(null)
  const [outcome, setOutcome] = useState<Outcome>(null)
  const question = useRef<HTMLParagraphElement>(null)
  // Where the focus goes back once the new token's dialog closes.
  const returnButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (step !== 'idle') question.current?.focus()
  }, [step])

  const failed = (result: Failed) => {
    setOutcome(failureOf(result.error))
  }
  /** « Créer un jeton », or a confirmed regeneration: the same call, the token shown once. */
  async function create() {
    setBusy(true)
    setOutcome(null)
    try {
      const result = await regenerate(deckId)
      if (result.ok) {
        setToken(result.token)
        setState('active')
      } else failed(result)
    } catch {
      setOutcome('error')
    } finally {
      setBusy(false)
      setStep('idle')
    }
  }
  async function confirm() {
    if (step === 'regenerate') {
      await create()
      return
    }
    setBusy(true)
    setOutcome(null)
    try {
      const result = await revoke(deckId)
      if (result.ok) {
        setToken(null)
        setState('revoked')
        setOutcome('revoked')
      } else failed(result)
    } catch {
      setOutcome('error')
    } finally {
      setBusy(false)
      setStep('idle')
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {state === 'active' && lastUsed && <p>{lastUsed}</p>}
      {state === 'active' && verifiedPublish && (
        <p role="note" className="rounded-lg border border-border bg-muted p-3">
          {t.verifiedHint}
        </p>
      )}
      {state === 'none' && <p>{t.none}</p>}
      {state === 'revoked' && outcome !== 'revoked' && <p>{t.revokedState}</p>}
      {state !== 'active' ? (
        <div className="flex flex-wrap gap-3">
          <Button
            size="lg"
            ref={returnButton}
            type="button"
            disabled={busy}
            onClick={() => void create()}
          >
            {busy ? messages.common.busy : t.create}
          </Button>
        </div>
      ) : step === 'idle' ? (
        <div className="flex flex-wrap gap-3">
          <Button
            size="lg"
            ref={returnButton}
            type="button"
            variant="outline"
            onClick={() => {
              setStep('regenerate')
            }}
          >
            {t.regenerate}
          </Button>
          <Button
            size="lg"
            type="button"
            variant="destructive"
            onClick={() => {
              setStep('revoke')
            }}
          >
            {t.revoke}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <p ref={question} tabIndex={-1} className="font-semibold">
            {step === 'regenerate' ? t.regenerateQuestion : t.revokeQuestion}
          </p>
          <div className="flex flex-wrap gap-3">
            <Button
              size="lg"
              type="button"
              variant={step === 'revoke' ? 'destructive' : 'default'}
              disabled={busy}
              onClick={() => void confirm()}
            >
              {busy
                ? messages.common.busy
                : step === 'regenerate'
                  ? t.regenerateConfirm
                  : t.revokeConfirm}
            </Button>
            <Button
              size="lg"
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setStep('idle')
              }}
            >
              {t.cancel}
            </Button>
          </div>
        </div>
      )}
      <TokenDialog
        locale={locale}
        token={token}
        returnFocus={returnButton}
        onHide={() => {
          setToken(null)
        }}
      />
      {outcome === 'revoked' && <Notice>{t.revoked}</Notice>}
      {outcome && outcome !== 'revoked' && (
        <Notice tone="error">{failureText(messages, outcome)}</Notice>
      )}
    </div>
  )
}
