'use client'
import { useId } from 'react'
import type { Locale } from '@/core/i18n/locales'
import { Button } from '@/site/ui/primitives/button'
import { Notice } from '@/site/ui/primitives/feedback/Notice'
import { TextField } from '@/site/ui/primitives/forms/TextField'
import { accountMessages } from '../messages'
import { useCodeSignIn } from '../ui/use-code-sign-in'

/**
 * Sign-in by a 6-digit code, on the page itself: the email (filled when known), then the code.
 * The account exists as soon as the code is entered; `onSignedIn` goes on from there. The logic
 * is `useCodeSignIn`'s; this is the kit's look of it.
 */
export function CodeSignIn({
  locale,
  email: knownEmail = '',
  submitLabel,
  onSignedIn,
}: {
  locale: Locale
  email?: string
  /** The last button's words when signing in does more (« Me connecter et suivre »). */
  submitLabel?: string
  onSignedIn: () => void | Promise<void>
}) {
  const t = accountMessages[locale].code
  const id = useId()
  // Server-rendered (the thanks page): a click before hydration would submit the form natively.
  const {
    step,
    email,
    setEmail,
    code,
    setCode,
    problem,
    busy,
    hydrated,
    askCode,
    signIn,
    changeEmail,
    resendIn,
    resend,
  } = useCodeSignIn({ email: knownEmail, onSignedIn })

  if (step === 'email')
    return (
      <form className="vs-form flex flex-col gap-5" noValidate onSubmit={askCode}>
        <TextField
          id={`${id}-email`}
          type="email"
          autoComplete="email"
          inputMode="email"
          required
          label={t.email}
          placeholder={t.emailPlaceholder}
          value={email}
          {...(problem === 'invalidEmail' ? { error: t.invalidEmail } : {})}
          onChange={(event) => {
            setEmail(event.target.value)
          }}
        />
        {problem === 'error' && <Notice tone="error">{t.error}</Notice>}
        <Button size="lg" type="submit" disabled={busy || !hydrated} className="vs-btn-main">
          {t.send}
        </Button>
      </form>
    )
  return (
    <form className="vs-form flex flex-col gap-5" noValidate onSubmit={signIn}>
      <p className="m-0 text-sm" role="status">
        {t.sent(email.trim())}
      </p>
      <TextField
        id={`${id}-code`}
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        required
        label={t.code}
        placeholder="1 2 3 4 5 6"
        className="tracking-widest"
        value={code}
        {...(problem === 'wrongCode' || problem === 'newCode' ? { error: t[problem] } : {})}
        onChange={(event) => {
          setCode(event.target.value)
        }}
      />
      {problem === 'error' && <Notice tone="error">{t.error}</Notice>}
      {problem === 'newCode' ? (
        <Button
          size="lg"
          type="button"
          disabled={busy || resendIn > 0}
          className="vs-btn-main"
          onClick={resend}
        >
          {t.askNewCode}
        </Button>
      ) : (
        <Button
          size="lg"
          type="submit"
          disabled={busy || code.length !== 6}
          className="vs-btn-main"
        >
          {submitLabel ?? t.submit}
        </Button>
      )}
      <Button
        type="button"
        variant="link"
        disabled={busy || resendIn > 0}
        className="self-center px-0 font-normal underline underline-offset-4"
        onClick={resend}
      >
        {resendIn > 0 ? t.resendIn(resendIn) : t.resend}
      </Button>
      <Button
        type="button"
        variant="link"
        className="self-center px-0 font-normal underline underline-offset-4"
        onClick={changeEmail}
      >
        {t.changeEmail}
      </Button>
    </form>
  )
}
