'use client'
import { useEffect, useId, useRef, useState, useTransition } from 'react'
import type { Locale } from '@/core/i18n/locales'
import { Button } from '@ds/primitives/button'
import { Field, FieldLabel } from '@ds/primitives/field'
import { Notice } from '@ds/primitives/feedback/Notice'
import { Textarea } from '@ds/primitives/textarea'
import { MAX_RATING_TEXT } from '../application/ratings'
import { catalogueMessages } from '../catalogue-messages'
import { deckMessages } from '../messages'
import { ratingErrorText } from './rating-errors'
import type { RatingResult } from './results'

/**
 * The deck owner's answer to a rating: « Répondre », or « Modifier la réponse » and « Supprimer la
 * réponse » when there is one. The action refreshes the page itself.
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
  answer: (rating: number, text: string) => Promise<RatingResult>
  removeAnswer: (rating: number) => Promise<RatingResult>
}) {
  const t = catalogueMessages[locale].ratings
  const id = useId()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState(current ?? '')
  // The page refreshes with the saved answer: the draft follows it (adjusted while rendering).
  const [seen, setSeen] = useState(current)
  if (seen !== current) {
    setSeen(current)
    setText(current ?? '')
  }
  const [error, setError] = useState<string | null>(null)
  const [busy, startTransition] = useTransition()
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
    setText(current ?? '')
    setError(null)
  }

  const run = (action: () => Promise<RatingResult>, done: boolean) => {
    startTransition(async () => {
      setError(null)
      try {
        const result = await action()
        if (!result.ok) setError(ratingErrorText(locale, result.error))
        else if (done) close()
        else toggle.current?.focus()
      } catch {
        setError(ratingErrorText(locale, 'unexpected'))
      }
    })
  }

  return (
    <div className="flex flex-col gap-3">
      {open && (
        <form
          className="flex flex-col gap-3"
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            run(() => answer(rating, text), true)
          }}
        >
          <Field>
            <FieldLabel htmlFor={`${id}-answer`}>{t.answerLabel}</FieldLabel>
            <Textarea
              id={`${id}-answer`}
              name="answer"
              maxLength={MAX_RATING_TEXT}
              value={text}
              onChange={(event) => {
                setText(event.target.value)
              }}
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy}>
              {t.answerSubmit}
            </Button>
            <Button type="button" variant="outline" disabled={busy} onClick={close}>
              {deckMessages[locale].common.cancel}
            </Button>
          </div>
        </form>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {!open && (
        <div className="flex flex-wrap gap-2">
          <Button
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
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => {
                run(() => removeAnswer(rating), false)
              }}
            >
              {t.answerDelete}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
