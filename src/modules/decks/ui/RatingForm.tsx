'use client'
import { zodResolver } from '@hookform/resolvers/zod'
import { useEffect, useId, useOptimistic, useRef, useState, useTransition } from 'react'
import { Controller, useForm } from 'react-hook-form'
import type { Locale } from '@/core/i18n/locales'
import { Button } from '@ds/primitives/button'
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@ds/primitives/field'
import { Notice } from '@ds/primitives/feedback/Notice'
import { Input } from '@ds/primitives/input'
import { Label } from '@ds/primitives/label'
import { Textarea } from '@ds/primitives/textarea'
import { MAX_RATING_TEXT, type RatingView } from '../application/ratings'
import { catalogueMessages } from '../catalogue-messages'
import { deckMessages } from '../messages'
import { focusRatingsHeading } from './rating-focus'
import { ratingErrorText } from './rating-errors'
import { ratingSchema, type RatingInput } from './rating-forms'
import { RatingStars } from './RatingStars'
import type { ActionError, RatingResult } from './results'
import { formatDate } from './format'

const focusRing =
  'outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'

/** The refusals a rating form shows under one of its fields; the others are the form's. */
const fieldOf = (error: ActionError): keyof RatingInput | null =>
  error === 'invalid_rating' ? 'stars' : error === 'too_long' ? 'body' : null

/**
 * Stars and comment of the visitor's rating (one per deck: saving again replaces it). The schema
 * is the server action's (rating-forms.ts): no stars, or a comment too long, is marked and focused
 * before any request; the server's refusals are shown under their field, or under the form.
 *
 * A first rating (`save`) waits for the server: it gives way to the own rating, so the focus moves
 * to the « Avis » heading. An edit (`onValid`) hands its values over at once: the own rating shows
 * them while they are sent, and opens the form again with `refused` if the server refuses them.
 */
export function RatingForm({
  locale,
  subject,
  initial,
  save,
  onValid,
  refused,
  onCancel,
}: {
  locale: Locale
  subject: number
  initial?: RatingInput
  save?: (subject: number, input: RatingInput) => Promise<RatingResult>
  onValid?: (input: RatingInput) => void
  /** Why the server refused the values in `initial` (the edit form opened again). */
  refused?: ActionError | null
  onCancel?: () => void
}) {
  const t = catalogueMessages[locale].ratings
  const id = useId()
  const [failure, setFailure] = useState<ActionError | null>(null)
  const form = useForm<RatingInput>({
    resolver: zodResolver(ratingSchema),
    defaultValues: initial ?? { stars: 0, body: '' },
    shouldFocusError: true,
  })
  const { errors, isSubmitting } = form.formState

  const refuse = (error: ActionError) => {
    const field = fieldOf(error)
    if (field) form.setError(field, { type: 'server', message: error }, { shouldFocus: true })
    else setFailure(error)
  }

  // The edit form opened again after a refusal says why, on its field when it has one.
  const shownRefusal = useRef(false)
  useEffect(() => {
    if (refused && !shownRefusal.current) {
      shownRefusal.current = true
      refuse(refused)
    }
  })

  const submit = form.handleSubmit(async (input) => {
    setFailure(null)
    if (onValid) {
      onValid(input)
      return
    }
    if (!save) return
    try {
      const result = await save(subject, input)
      if (!result.ok) refuse(result.error)
      else focusRatingsHeading()
    } catch {
      setFailure('unexpected')
    }
  })

  const message = (field: keyof RatingInput) => {
    const code = errors[field]?.message
    return code ? ratingErrorText(locale, code as ActionError) : undefined
  }
  const starsError = message('stars')
  const bodyError = message('body')

  return (
    <form className="flex flex-col gap-4" noValidate onSubmit={(event) => void submit(event)}>
      <Controller
        control={form.control}
        name="stars"
        render={({ field }) => (
          <FieldSet data-invalid={Boolean(starsError)}>
            <FieldLegend variant="label">{t.yourRating}</FieldLegend>
            <div className="flex flex-wrap gap-2">
              {[1, 2, 3, 4, 5].map((n) => (
                <Label
                  key={n}
                  className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-border px-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary has-[:checked]:text-primary-foreground has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring`}
                >
                  <Input
                    // The first star takes the focus when the group is refused.
                    ref={n === 1 ? field.ref : undefined}
                    type="radio"
                    name={`${id}-stars`}
                    value={n}
                    checked={field.value === n}
                    aria-invalid={starsError ? true : undefined}
                    aria-describedby={starsError ? `${id}-stars-error` : undefined}
                    className="sr-only size-px"
                    onBlur={field.onBlur}
                    onChange={() => {
                      field.onChange(n)
                    }}
                  />
                  {t.starOption(n)}
                </Label>
              ))}
            </div>
            {starsError && <FieldError id={`${id}-stars-error`}>{starsError}</FieldError>}
          </FieldSet>
        )}
      />
      <Field data-invalid={Boolean(bodyError)}>
        <FieldLabel htmlFor={`${id}-body`}>{t.commentLabel}</FieldLabel>
        <Textarea
          id={`${id}-body`}
          maxLength={MAX_RATING_TEXT}
          aria-invalid={bodyError ? true : undefined}
          aria-describedby={[`${id}-hint`, bodyError ? `${id}-body-error` : null]
            .filter(Boolean)
            .join(' ')}
          {...form.register('body')}
        />
        <FieldDescription id={`${id}-hint`}>{t.commentHint}</FieldDescription>
        {bodyError && <FieldError id={`${id}-body-error`}>{bodyError}</FieldError>}
      </Field>
      {failure && <Notice tone="error">{ratingErrorText(locale, failure)}</Notice>}
      <div className="flex flex-wrap gap-2">
        <Button size="lg" type="submit" disabled={isSubmitting}>
          {initial ? t.save : t.publish}
        </Button>
        {onCancel && (
          <Button
            size="lg"
            type="button"
            variant="outline"
            disabled={isSubmitting}
            onClick={onCancel}
          >
            {deckMessages[locale].common.cancel}
          </Button>
        )}
      </div>
    </form>
  )
}

/**
 * The visitor's own rating above the list: its stars, date and text, « Masqué par la modération »
 * when hidden, « Modifier mon avis » (only when they may still write) and « Supprimer mon avis »
 * with an inline confirmation.
 *
 * An edit is optimistic: the new stars and text are shown as soon as the form is sent, and the
 * rating goes back to what it was if the server refuses them; the form then opens again with the
 * values typed and the reason. A delete waits for the server.
 */
export function OwnRating({
  locale,
  subject,
  rating,
  canEdit,
  save,
  remove,
}: {
  locale: Locale
  subject: number
  rating: RatingView
  canEdit: boolean
  save: (subject: number, input: RatingInput) => Promise<RatingResult>
  remove: (rating: number) => Promise<RatingResult>
}) {
  const t = catalogueMessages[locale].ratings
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // The values the server refused, and why: the edit form opens again with them.
  const [refusedEdit, setRefusedEdit] = useState<{
    input: RatingInput
    error: ActionError
  } | null>(null)
  const [shown, showEdit] = useOptimistic<RatingInput, RatingInput>(
    { stars: rating.stars, body: rating.body },
    (_, edited) => edited,
  )
  const [busy, startTransition] = useTransition()
  const editButton = useRef<HTMLButtonElement>(null)
  const returnFocus = useRef(false)

  // The edit form closes with the focused field in it: the focus goes back to « Modifier mon avis ».
  useEffect(() => {
    if (!editing && returnFocus.current) {
      returnFocus.current = false
      editButton.current?.focus()
    }
  }, [editing])

  const closeEdit = () => {
    returnFocus.current = true
    setRefusedEdit(null)
    setEditing(false)
  }

  const sendEdit = (input: RatingInput) => {
    closeEdit()
    setError(null)
    const reopen = (refusal: ActionError) => {
      setRefusedEdit({ input, error: refusal })
      setEditing(true)
    }
    startTransition(async () => {
      showEdit(input)
      try {
        const result = await save(subject, input)
        if (!result.ok) reopen(result.error)
      } catch {
        reopen('unexpected')
      }
    })
  }

  const confirmDelete = () => {
    startTransition(async () => {
      setError(null)
      try {
        const result = await remove(rating.id)
        if (!result.ok) setError(ratingErrorText(locale, result.error))
        else focusRatingsHeading()
      } catch {
        setError(ratingErrorText(locale, 'unexpected'))
      }
    })
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border p-4">
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <strong className="font-semibold">{t.yours}</strong>
        <RatingStars locale={locale} stars={shown.stars} />
        <span className="text-muted-foreground">{formatDate(locale, rating.createdAt)}</span>
      </p>
      {rating.hidden && (
        <div className="text-sm">
          <p className="font-medium">{t.hiddenByModeration}</p>
          <p className="text-muted-foreground">{t.hiddenHelp}</p>
        </div>
      )}
      {shown.body && <p className="text-sm whitespace-pre-line wrap-anywhere">{shown.body}</p>}
      {editing && (
        <RatingForm
          key={refusedEdit ? 'refused' : 'edit'}
          locale={locale}
          subject={subject}
          initial={refusedEdit?.input ?? { stars: rating.stars, body: rating.body }}
          refused={refusedEdit?.error ?? null}
          onValid={sendEdit}
          onCancel={closeEdit}
        />
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {confirming ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm">{t.deleteConfirm}</p>
          <Button
            size="lg"
            type="button"
            variant="destructive"
            disabled={busy}
            onClick={confirmDelete}
          >
            {t.deleteYes}
          </Button>
          <Button
            size="lg"
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => {
              setConfirming(false)
            }}
          >
            {deckMessages[locale].common.cancel}
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {canEdit && (
            <Button
              size="lg"
              ref={editButton}
              type="button"
              variant="outline"
              aria-expanded={editing}
              className={focusRing}
              onClick={() => {
                if (editing) closeEdit()
                else setEditing(true)
              }}
            >
              {t.edit}
            </Button>
          )}
          <Button
            size="lg"
            type="button"
            variant="outline"
            onClick={() => {
              setConfirming(true)
            }}
          >
            {t.delete}
          </Button>
        </div>
      )}
    </div>
  )
}
