'use client'
import { useEffect, useId, useRef } from 'react'
import type { Locale } from '@/core/i18n/locales'
import { Button } from '@ds/primitives/button'
import { TextField } from '@ds/primitives/forms/TextField'
import { deckMessages } from '../messages'
import { CopyButton } from './CopyButton'

/**
 * A publish token, shown once right after the server made it, inside the dialog that names it
 * (`TokenDialog`). It lives only in the caller's state: never stored, logged or put in an address.
 * "I have copied the token" removes it for good.
 */
export function TokenReveal({
  locale,
  token,
  onHide,
}: {
  locale: Locale
  token: string
  onHide: () => void
}) {
  const t = deckMessages[locale].token
  const id = useId()
  const warning = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    warning.current?.focus()
  }, [])
  return (
    <div className="flex flex-col gap-4">
      <p ref={warning} tabIndex={-1} className="font-semibold outline-none">
        {t.warning}
      </p>
      <TextField
        id={`${id}-token`}
        label={t.label}
        value={token}
        readOnly
        autoComplete="off"
        spellCheck={false}
        className="font-mono"
        onFocus={(event) => {
          event.currentTarget.select()
        }}
      />
      <p className="text-sm text-muted-foreground">{t.where}</p>
      <CopyButton value={token} label={t.copy} copied={t.copied} failed={t.copyFailed} />
      <div>
        <Button size="lg" type="button" onClick={onHide}>
          {t.hide}
        </Button>
      </div>
    </div>
  )
}
