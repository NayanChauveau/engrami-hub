'use client'
import { zodResolver } from '@hookform/resolvers/zod'
import { useEffect, useId, useRef, useState, useTransition } from 'react'
import { useForm } from 'react-hook-form'
import type { Locale } from '@/core/i18n/locales'
import { Button } from '@ds/primitives/button'
import { Field, FieldError, FieldLabel } from '@ds/primitives/field'
import { Notice } from '@ds/primitives/feedback/Notice'
import { Textarea } from '@ds/primitives/textarea'
import { MAX_RATING_TEXT } from '../application/ratings'
import { catalogueMessages } from '../catalogue-messages'
import { deckMessages } from '../messages'
import { ratingErrorText } from './rating-errors'
import { answerSchema, type AnswerInput } from './rating-forms'
import type { ActionError, RatingResult } from './results'

/** The answer's own refusals, shown under its field; the others are the form's. */
const isTextError = (error: unknown): error is 'empty_answer' | 'too_long' =>
  error === 'empty_answer' || error === 'too_long'

/**
 * The deck owner's answer to a rating: « Répondre », or « Modifier la réponse » and « Supprimer la
 * réponse » when there is one. The schema is the server action's (rating-forms.ts): an empty or
 * too long answer is marked and focused before any request. The action refreshes the page itself.
 */
export function RatingAnswerForm({
  locale,
  rating,
  current,
  answer,
  removeAnswer,
}: {
  locale: Locale
  rating: number
  /** The answer as published, or null. */
  current: string | null
  answer: (rating: number, input: AnswerInput) => Promise<RatingResult>
  removeAnswer: (rating: number) => Promise<RatingResult>
}) {
  const t = catalogueMessages[locale].ratings
  const id = useId()
  const [open, setOpen] = useState(false)
  // The page refreshes with the saved answer: the draft follows it (`values` resets the form).
  const form = useForm<AnswerInput>({
    resolver: zodResolver(answerSchema),
    values: { text: current ?? '' },
    shouldFocusError: true,
  })
  const [failure, setFailure] = useState<ActionError | null>(null)
  const [busy, startTransition] = useTransition()
  const { errors, isSubmitting } = form.formState
  const textError = errors.text?.message
  const toggle = useRef<HTMLButtonElement>(null)
  const returnFocus = useRef(false)

  // Closing the form removes the focused field: it goes back to the button that opened it.
  useEffect(() => {
    if (!open && returnFocus.current) {
      returnFocus.current = false
      toggle.current?.focus()
    }
  }, [open])

  const close = () => {
    returnFocus.current = true
    setOpen(false)
    form.reset({ text: current ?? '' })
    setFailure(null)
  }

  // Called from the submit event only: `close` moves the focus (a ref).
  const send = async (input: AnswerInput) => {
    setFailure(null)
    try {
      const result = await answer(rating, input)
      if (result.ok) close()
      else if (isTextError(result.error))
        form.setError('text', { type: 'server', message: result.error }, { shouldFocus: true })
      else setFailure(result.error)
    } catch {
      setFailure('unexpected')
    }
  }

  const deleteAnswer = () => {
    startTransition(async () => {
      setFailure(null)
      try {
        const result = await removeAnswer(rating)
        if (!result.ok) setFailure(result.error)
        else toggle.current?.focus()
      } catch {
        setFailure('unexpected')
      }
    })
  }

  return (
    <div className="flex flex-col gap-3">
      {open && (
        <form
          className="flex flex-col gap-3"
          noValidate
          onSubmit={(event) => void form.handleSubmit(send)(event)}
        >
          <Field data-invalid={Boolean(textError)}>
            <FieldLabel htmlFor={`${id}-answer`}>{t.answerLabel}</FieldLabel>
            <Textarea
              id={`${id}-answer`}
              maxLength={MAX_RATING_TEXT}
              aria-invalid={textError ? true : undefined}
              aria-describedby={textError ? `${id}-answer-error` : undefined}
              {...form.register('text')}
            />
            {isTextError(textError) && (
              <FieldError id={`${id}-answer-error`}>
                {ratingErrorText(locale, textError)}
              </FieldError>
            )}
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button size="lg" type="submit" disabled={isSubmitting}>
              {t.answerSubmit}
            </Button>
            <Button
              size="lg"
              type="button"
              variant="outline"
              disabled={isSubmitting}
              onClick={close}
            >
              {deckMessages[locale].common.cancel}
            </Button>
          </div>
        </form>
      )}
      {failure && <Notice tone="error">{ratingErrorText(locale, failure)}</Notice>}
      {!open && (
        <div className="flex flex-wrap gap-2">
          <Button
            size="lg"
            ref={toggle}
            type="button"
            variant="outline"
            onClick={() => {
              setOpen(true)
            }}
          >
            {current === null ? t.answer : t.answerEdit}
          </Button>
          {current !== null && (
            <Button
              size="lg"
              type="button"
              variant="outline"
              disabled={busy}
              onClick={deleteAnswer}
            >
              {t.answerDelete}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
