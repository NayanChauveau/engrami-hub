'use client'
import { useId, useState, type SyntheticEvent } from 'react'
import type { Locale } from '@/core/i18n/locales'
import { Button } from '@ds/primitives/button'
import { Notice } from '@ds/primitives/feedback/Notice'
import { TextField } from '@ds/primitives/forms/TextField'
import { deckMessages, failureText } from '../messages'
import { failureOf, type ActionError, type CreateDeckResult, type Failure } from './results'

type FieldError = 'invalid_deck_id' | 'deck_exists' | 'deck_limit' | 'no_handle'
const isFieldError = (error: ActionError): error is FieldError =>
  error === 'invalid_deck_id' ||
  error === 'deck_exists' ||
  error === 'deck_limit' ||
  error === 'no_handle'

/** Creates a deck from its `deck.id`, then hands its first token to `onCreated` (shown once). */
export function NewDeckForm({
  locale,
  create,
  onCreated,
}: {
  locale: Locale
  create: (deckId: string) => Promise<CreateDeckResult>
  onCreated: (deckId: string, token: string) => void
}) {
  const messages = deckMessages[locale]
  const t = messages.space
  const id = useId()
  const [deckId, setDeckId] = useState('')
  const [fieldError, setFieldError] = useState<FieldError | null>(null)
  const [failure, setFailure] = useState<Failure | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault()
    setFailure(null)
    if (!deckId.trim()) {
      setFieldError('invalid_deck_id')
      return
    }
    setBusy(true)
    try {
      const result = await create(deckId.trim())
      if (result.ok) {
        setFieldError(null)
        setDeckId('')
        onCreated(result.deckId, result.token)
      } else if (isFieldError(result.error)) setFieldError(result.error)
      else setFailure(failureOf(result.error))
    } catch {
      setFailure('error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="flex flex-col gap-6" noValidate onSubmit={(event) => void submit(event)}>
      <TextField
        id={`${id}-deck`}
        name="deckId"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        required
        maxLength={100}
        label={t.deckIdLabel}
        description={t.deckIdHint}
        value={deckId}
        {...(fieldError ? { error: t.createErrors[fieldError] } : {})}
        onChange={(event) => {
          setDeckId(event.target.value)
        }}
      />
      <div>
        <Button type="submit" disabled={busy}>
          {busy ? messages.common.busy : t.newSubmit}
        </Button>
      </div>
      {failure && <Notice tone="error">{failureText(messages, failure)}</Notice>}
    </form>
  )
}
