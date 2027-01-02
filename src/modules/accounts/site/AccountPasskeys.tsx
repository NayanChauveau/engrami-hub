'use client'
import { useId, useState } from 'react'
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import type { AccountLook } from '@/core/slots/AccountSections'
import type { Locale } from '@/core/i18n/locales'
import { QueryIsland } from '@/core/query/QueryIsland'
import { Button } from '@/site/ui/primitives/button'
import { Notice } from '@/site/ui/primitives/feedback/Notice'
import { TextField } from '@/site/ui/primitives/forms/TextField'
import { accountMessages } from '../messages'
import { lookOf } from '../ui/account-client'
import { passkeyDeviceOf } from '../ui/passkey-browser'
import { passkeyWhenText, useAccountPasskeys } from '../ui/use-account-passkeys'

/**
 * « Passkeys » under « Connexion » (CPT-101, CPT-103, CPT-104; Site-Compte, Site-Compte-mobile):
 * each passkey with when it was added and last served, « Supprimer » after a confirmation, and
 * « Ajouter une passkey » where the device can make one, a code by email first when the sign-in is
 * not recent. The logic is `useAccountPasskeys`'s; this is the kit's look of it.
 */
function PasskeysList({
  locale,
  email,
  look,
  now,
}: {
  locale: Locale
  email: string
  look?: AccountLook | undefined
  now: () => Date
}) {
  const t = accountMessages[locale].account
  const p = accountMessages[locale].passkeys
  const id = useId()
  const [code, setCode] = useState('')
  const state = useAccountPasskeys()
  const way = p.way[passkeyDeviceOf(typeof navigator === 'undefined' ? '' : navigator.userAgent)]
  const confirming = state.passkeys.find((passkey) => passkey.id === state.confirming)
  const asking = ['code', 'wrongCode', 'expiredCode'].includes(state.adding)
  return (
    <div data-slot="account-passkeys" className="flex flex-col gap-3">
      <h3 id={`${id}-title`}>{t.passkeysTitle}</h3>
      {state.passkeys.length > 0 && (
        <ul aria-labelledby={`${id}-title`} className="flex flex-col gap-3">
          {state.passkeys.map((passkey) => (
            <li
              key={passkey.id}
              data-slot="account-passkey"
              className="flex items-center justify-between gap-3"
            >
              <span className="flex flex-col">
                <span data-slot="account-passkey-name">{passkey.name}</span>
                <span className={look?.hintClassName ?? 'text-muted-foreground'}>
                  {passkeyWhenText(passkey, now(), locale, t)}
                </span>
              </span>
              <Button
                type="button"
                {...lookOf(look, look?.removePasskey, 'link')}
                data-action="remove-passkey"
                disabled={state.removing !== null}
                onClick={() => {
                  state.ask(passkey.id)
                }}
              >
                {t.removePasskey}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {confirming && (
        <div data-slot="account-passkey-confirm" role="alertdialog" className="flex flex-col gap-3">
          <strong>{t.removePasskeyTitle(confirming.name)}</strong>
          <p className="m-0">{t.removePasskeyText}</p>
          <div className="flex flex-wrap gap-3">
            <Button
              type="button"
              {...lookOf(look, look?.removePasskeyConfirm, 'destructive')}
              data-action="remove-passkey-confirm"
              disabled={state.removing !== null}
              aria-busy={state.removing !== null ? true : undefined}
              onClick={state.remove}
            >
              {t.removePasskey}
            </Button>
            <Button
              type="button"
              {...lookOf(look, look?.passkeyCancel, 'outline')}
              onClick={state.cancel}
            >
              {t.cancel}
            </Button>
          </div>
        </div>
      )}
      {asking ? (
        <form
          data-slot="account-passkey-code"
          className="flex flex-col gap-3"
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            state.submitCode(code)
          }}
        >
          <strong>{t.passkeyCodeTitle}</strong>
          <p className="m-0">{t.passkeyCodeText(email, way)}</p>
          <TextField
            id={`${id}-code`}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={7}
            required
            label={t.passkeyCode}
            value={code}
            {...(state.adding === 'wrongCode' ? { error: t.passkeyWrongCode } : {})}
            {...(state.adding === 'expiredCode' ? { error: t.passkeyExpiredCode } : {})}
            onChange={(event) => {
              setCode(event.target.value)
            }}
          />
          <Button type="button" variant="link" onClick={state.resendCode}>
            {t.passkeyCodeResend}
          </Button>
          <div className="flex flex-wrap gap-3">
            <Button type="submit" {...lookOf(look, look?.passkeyContinue, 'default')}>
              {t.passkeyCodeSubmit}
            </Button>
            <Button
              type="button"
              {...lookOf(look, look?.passkeyCancel, 'outline')}
              onClick={() => {
                setCode('')
                state.stopAdding()
              }}
            >
              {t.cancel}
            </Button>
          </div>
        </form>
      ) : (
        state.canAdd && (
          <Button
            type="button"
            {...lookOf(look, look?.addPasskey, 'outline')}
            data-action="add-passkey"
            disabled={state.adding === 'busy'}
            aria-busy={state.adding === 'busy' ? true : undefined}
            onClick={state.startAdding}
          >
            {t.addPasskey}
          </Button>
        )
      )}
      {state.adding === 'added' && <Notice>{t.passkeyAdded2}</Notice>}
      {state.adding === 'failed' && (
        <Notice tone="error" attributes={look?.notices?.error}>
          {t.passkeyFailed}
        </Notice>
      )}
      {state.failed && (
        <Notice tone="error" attributes={look?.notices?.error}>
          {t.passkeysError}
        </Notice>
      )}
    </div>
  )
}

export function AccountPasskeys({
  locale,
  email,
  look,
  now = () => new Date(),
  client,
}: {
  locale: Locale
  /** The account's address, where the code is sent (CPT-101). */
  email: string
  look?: AccountLook | undefined
  /** The time « utilisée il y a 3 jours » counts from (a test sets it). */
  now?: () => Date
  /** A cache of its own (a test's); none: the page's, shared by its islands. */
  client?: QueryClient
}) {
  const list = <PasskeysList locale={locale} email={email} look={look} now={now} />
  return client ? (
    <QueryClientProvider client={client}>{list}</QueryClientProvider>
  ) : (
    <QueryIsland>{list}</QueryIsland>
  )
}
