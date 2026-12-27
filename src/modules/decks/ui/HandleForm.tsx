'use client'
import { zodResolver } from '@hookform/resolvers/zod'
import { useId, useState } from 'react'
import { useForm } from 'react-hook-form'
import type { Locale } from '@/core/i18n/locales'
import { Button } from '@ds/primitives/button'
import { Notice } from '@ds/primitives/feedback/Notice'
import { TextField } from '@ds/primitives/forms/TextField'
import { deckMessages, failureText } from '../messages'
import { handleSchema, type HandleInput } from './account-forms'
import { failureOf, type HandleResult, type Failure } from './results'

type FieldError = 'invalid_handle' | 'reserved_handle' | 'handle_taken' | 'handle_already_chosen'
const isFieldError = (error: unknown): error is FieldError =>
  error === 'invalid_handle' ||
  error === 'reserved_handle' ||
  error === 'handle_taken' ||
  error === 'handle_already_chosen'

/**
 * Chooses the author's public handle, once. The schema is the server action's (account-forms.ts):
 * a handle it refuses is marked and focused before any request; the server's refusals (taken,
 * already chosen) are shown under the field too. The page refreshes on success.
 */
export function HandleForm({
  locale,
  choose,
}: {
  locale: Locale
  choose: (input: HandleInput) => Promise<HandleResult>
}) {
  const messages = deckMessages[locale]
  const t = messages.space
  const id = useId()
  const [failure, setFailure] = useState<Failure | null>(null)
  const form = useForm<HandleInput>({
    resolver: zodResolver(handleSchema),
    defaultValues: { handle: '' },
    shouldFocusError: true,
  })
  const { errors, isSubmitting } = form.formState
  const error = errors.handle?.message

  const submit = form.handleSubmit(async (input) => {
    setFailure(null)
    try {
      const result = await choose(input)
      if (result.ok) return
      if (isFieldError(result.error))
        form.setError('handle', { type: 'server', message: result.error }, { shouldFocus: true })
      else setFailure(failureOf(result.error))
    } catch {
      setFailure('error')
    }
  })

  return (
    <form className="flex flex-col gap-6" noValidate onSubmit={(event) => void submit(event)}>
      <TextField
        id={`${id}-handle`}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        required
        minLength={3}
        maxLength={30}
        label={t.handleLabel}
        description={t.handleHint}
        {...(isFieldError(error) ? { error: t.handleErrors[error] } : {})}
        {...form.register('handle')}
      />
      <div>
        <Button size="lg" type="submit" disabled={isSubmitting}>
          {isSubmitting ? messages.common.busy : t.handleSubmit}
        </Button>
      </div>
      {failure && <Notice tone="error">{failureText(messages, failure)}</Notice>}
    </form>
  )
}
