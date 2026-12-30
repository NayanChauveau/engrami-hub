'use client'
import { zodResolver } from '@hookform/resolvers/zod'
import Link from 'next/link'
import { useState, useTransition } from 'react'
import { useForm } from 'react-hook-form'
import type { Locale } from '@/core/i18n/locales'
import { Button } from '@ds/primitives/button'
import { Notice } from '@ds/primitives/feedback/Notice'
import { TextField } from '@ds/primitives/forms/TextField'
import { signInPath } from '@/modules/accounts/paths'
import { deckMessages } from '../messages'
import { authorizeDevicePath } from '../paths'
import { deviceCodeSchema, MAX_DEVICE_CODE, type DeviceCodeInput } from './account-forms'
import { journeyEvent, trackJourney } from './journey'
import { failureOf, type Failed, type Failure } from './results'

export type AuthorizationState = 'code' | 'signIn' | 'pending' | 'invalid' | 'approved' | 'denied'
export type DeviceDecision = { ok: true; state: 'approved' | 'denied' | 'invalid' } | Failed
/** The page's refusal, as the form's errors (one object: the form syncs on its identity). */
const REFUSED_CODE = { code: { type: 'server', message: 'invalid_code' } } as const

/**
 * The code form of the authorization page. It is a plain GET form (the page reads `?code=`), so it
 * works without JavaScript; with it, the schema the page applies (account-forms.ts) refuses a code
 * in the wrong format before leaving the page, under the field that then takes the focus.
 */
function DeviceCodeForm({
  locale,
  code,
  refused,
}: {
  locale: Locale
  code: string
  /** The page refused the code it was given (same message as the form's own check). */
  refused: boolean
}) {
  const t = deckMessages[locale].devices
  const form = useForm<DeviceCodeInput>({
    resolver: zodResolver(deviceCodeSchema),
    defaultValues: { code },
    shouldFocusError: true,
    ...(refused ? { errors: REFUSED_CODE } : {}),
  })
  const invalid = Boolean(form.formState.errors.code)
  return (
    <form
      method="get"
      action={authorizeDevicePath(locale)}
      className="flex flex-col gap-4"
      noValidate
      onSubmit={(event) => {
        // A valid code leaves by the form's own GET; only a refused one stays here, marked.
        if (!deviceCodeSchema.safeParse(form.getValues()).success)
          void form.handleSubmit(() => undefined)(event)
      }}
    >
      <TextField
        id="anki-code"
        label={t.codeLabel}
        description={t.codeHint}
        maxLength={MAX_DEVICE_CODE}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        required
        {...(invalid ? { error: t.codeInvalid } : {})}
        // In the server's HTML too, for a visitor without JavaScript.
        defaultValue={code}
        {...form.register('code')}
      />
      <Button size="lg" type="submit">
        {t.continue}
      </Button>
    </form>
  )
}

export function AuthorizeDeviceView({
  locale,
  state,
  code,
  codeRefused = false,
  deviceName,
  approve,
  deny,
}: {
  locale: Locale
  state: AuthorizationState
  code: string
  /** `state` is « code » because the code given in the address has the wrong format. */
  codeRefused?: boolean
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
        if (result.ok) {
          setOutcome(result.state)
          if (result.state === 'approved')
            trackJourney(journeyEvent.ankiConnected, { privateLocale: locale })
        } else setFailure(failureOf(result.error))
      } catch {
        setFailure('error')
      }
    })
  }
  return (
    <div className="mx-auto w-full max-w-xl px-4 py-10">
      <section className="flex flex-col gap-5 rounded-[var(--radius)] bg-card p-6 text-card-foreground shadow-[var(--shadow-card)]">
        <h1 className="text-2xl font-bold">{t.title}</h1>
        {shown === 'code' && <DeviceCodeForm locale={locale} code={code} refused={codeRefused} />}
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
