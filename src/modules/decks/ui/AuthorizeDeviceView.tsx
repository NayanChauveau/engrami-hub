'use client'
import Link from 'next/link'
import { useState, useTransition } from 'react'
import type { Locale } from '@/core/i18n/locales'
import { Button } from '@ds/primitives/button'
import { Notice } from '@ds/primitives/feedback/Notice'
import { TextField } from '@ds/primitives/forms/TextField'
import { signInPath } from '@/modules/accounts/paths'
import { deckMessages } from '../messages'
import { authorizeDevicePath } from '../paths'
import { failureOf, type Failed, type Failure } from './results'

export type AuthorizationState = 'code' | 'signIn' | 'pending' | 'invalid' | 'approved' | 'denied'
export type DeviceDecision = { ok: true; state: 'approved' | 'denied' | 'invalid' } | Failed
export function AuthorizeDeviceView({
  locale,
  state,
  code,
  deviceName,
  approve,
  deny,
}: {
  locale: Locale
  state: AuthorizationState
  code: string
  deviceName?: string | undefined
  approve?: (() => Promise<DeviceDecision>) | undefined
  deny?: (() => Promise<DeviceDecision>) | undefined
}) {
  const t = deckMessages[locale].devices
  const [outcome, setOutcome] = useState<AuthorizationState | null>(null)
  const [failure, setFailure] = useState<Failure | null>(null)
  const [busy, startTransition] = useTransition()
  const shown = outcome ?? state
  const act = (action: (() => Promise<DeviceDecision>) | undefined) => {
    if (!action) return
    startTransition(async () => {
      setFailure(null)
      try {
        const result = await action()
        if (result.ok) setOutcome(result.state)
        else setFailure(failureOf(result.error))
      } catch {
        setFailure('error')
      }
    })
  }
  return (
    <div className="mx-auto w-full max-w-xl px-4 py-10">
      <section className="flex flex-col gap-5 rounded-[var(--radius)] bg-card p-6 text-card-foreground shadow-[var(--shadow-card)]">
        <h1 className="text-2xl font-bold">{t.title}</h1>
        {shown === 'code' && (
          <form method="get" action={authorizeDevicePath(locale)} className="flex flex-col gap-4">
            <TextField
              id="anki-code"
              name="code"
              label={t.codeLabel}
              defaultValue={code}
              maxLength={40}
              autoComplete="off"
              required
            />
            <Button type="submit">{t.continue}</Button>
          </form>
        )}
        {shown === 'signIn' && (
          <>
            <p>{t.signInLead}</p>
            <Button asChild size="lg">
              <Link
                href={`${signInPath(locale)}?retour=${encodeURIComponent(authorizeDevicePath(locale, code))}`}
              >
                {t.signIn}
              </Link>
            </Button>
          </>
        )}
        {shown === 'pending' && (
          <>
            <p className="font-mono text-3xl tracking-widest">{code}</p>
            <p>{t.compare}</p>
            <p className="break-words text-muted-foreground">{deviceName}</p>
            <div className="flex flex-wrap gap-3">
              <Button
                type="button"
                size="lg"
                disabled={busy}
                onClick={() => {
                  act(approve)
                }}
              >
                {t.approve}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="lg"
                disabled={busy}
                onClick={() => {
                  act(deny)
                }}
              >
                {t.deny}
              </Button>
            </div>
          </>
        )}
        {(shown === 'approved' || shown === 'denied' || shown === 'invalid') && (
          <Notice>{t[shown]}</Notice>
        )}
        {failure && (
          <Notice tone="error">
            {deckMessages[locale].common[failure === 'signed_out' ? 'signedOut' : failure]}
          </Notice>
        )}
      </section>
    </div>
  )
}
