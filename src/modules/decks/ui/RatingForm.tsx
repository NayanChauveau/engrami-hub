'use client'
import { useId, useState, useTransition } from 'react'
import type { Locale } from '@/core/i18n/locales'
import { Button } from '@/core/ui/button'
import { Field, FieldDescription, FieldLabel, FieldLegend, FieldSet } from '@/core/ui/field'
import { Notice } from '@/core/ui/feedback/Notice'
import { Input } from '@/core/ui/input'
import { Label } from '@/core/ui/label'
import { Textarea } from '@/core/ui/textarea'
import { MAX_RATING_TEXT, type RatingView } from '../application/ratings'
import { catalogueMessages } from '../catalogue-messages'
import { deckMessages } from '../messages'
import { ratingErrorText } from './rating-errors'
import { RatingStars } from './RatingStars'
import type { RatingResult } from './results'
import { formatDate } from './format'

const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'

/**
 * Stars and comment of the visitor's rating (one per deck: saving again replaces it). The action
 * refreshes the page itself; `onDone` closes an edit.
 */
export function RatingForm({
  locale,
  subject,
  initial,
  save,
  onDone,
}: {
  locale: Locale
  subject: number
  initial?: { stars: number; body: string }
  save: (subject: number, stars: number, body: string) => Promise<RatingResult>
  onDone?: () => void
}) {
  const t = catalogueMessages[locale].ratings
  const id = useId()
  const [stars, setStars] = useState(initial?.stars ?? 0)
  const [body, setBody] = useState(initial?.body ?? '')
  const [error, setError] = useState<string | null>(null)
  const [busy, startTransition] = useTransition()

  const submit = () => {
    if (stars < 1) {
      setError(t.errors.invalid_rating)
      return
    }
    startTransition(async () => {
      setError(null)
      try {
        const result = await save(subject, stars, body)
        if (!result.ok) setError(ratingErrorText(locale, result.error))
        else onDone?.()
      } catch {
        setError(ratingErrorText(locale, 'unexpected'))
      }
    })
  }

  return (
    <form
      className="flex flex-col gap-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <FieldSet>
        <FieldLegend variant="label">{t.yourRating}</FieldLegend>
        <div className="flex flex-wrap gap-2">
          {[1, 2, 3, 4, 5].map((n) => (
            <Label
              key={n}
              className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-border px-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary has-[:checked]:text-primary-foreground has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring`}
            >
              <Input
                type="radio"
                name={`${id}-stars`}
                value={n}
                checked={stars === n}
                className="sr-only size-px"
                onChange={() => {
                  setStars(n)
                }}
              />
              {t.starOption(n)}
            </Label>
          ))}
        </div>
      </FieldSet>
      <Field>
        <FieldLabel htmlFor={`${id}-body`}>{t.commentLabel}</FieldLabel>
        <Textarea
          id={`${id}-body`}
          name="body"
          maxLength={MAX_RATING_TEXT}
          value={body}
          aria-describedby={`${id}-hint`}
          onChange={(event) => {
            setBody(event.target.value)
          }}
        />
        <FieldDescription id={`${id}-hint`}>{t.commentHint}</FieldDescription>
      </Field>
      {error && <Notice tone="error">{error}</Notice>}
      <div>
        <Button type="submit" disabled={busy}>
          {initial ? t.save : t.publish}
        </Button>
      </div>
    </form>
  )
}

/**
 * The visitor's own rating above the list: its stars, date and text, « Masqué par la modération »
 * when hidden, « Modifier mon avis » (only when they may still write) and « Supprimer mon avis »
 * with an inline confirmation.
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
  save: (subject: number, stars: number, body: string) => Promise<RatingResult>
  remove: (rating: number) => Promise<RatingResult>
}) {
  const t = catalogueMessages[locale].ratings
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, startTransition] = useTransition()

  const confirmDelete = () => {
    startTransition(async () => {
      setError(null)
      try {
        const result = await remove(rating.id)
        if (!result.ok) setError(ratingErrorText(locale, result.error))
      } catch {
        setError(ratingErrorText(locale, 'unexpected'))
      }
    })
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border p-4">
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <strong className="font-semibold">{t.yours}</strong>
        <RatingStars locale={locale} stars={rating.stars} />
        <span className="text-muted-foreground">{formatDate(locale, rating.createdAt)}</span>
      </p>
      {rating.hidden && (
        <div className="text-sm">
          <p className="font-medium">{t.hiddenByModeration}</p>
          <p className="text-muted-foreground">{t.hiddenHelp}</p>
        </div>
      )}
      {rating.body && <p className="text-sm whitespace-pre-line wrap-anywhere">{rating.body}</p>}
      {editing && (
        <RatingForm
          key="edit"
          locale={locale}
          subject={subject}
          initial={{ stars: rating.stars, body: rating.body }}
          save={save}
          onDone={() => {
            setEditing(false)
          }}
        />
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {confirming ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm">{t.deleteConfirm}</p>
          <Button type="button" variant="destructive" disabled={busy} onClick={confirmDelete}>
            {t.deleteYes}
          </Button>
          <Button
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
              type="button"
              variant="outline"
              aria-expanded={editing}
              className={focusRing}
              onClick={() => {
                setEditing((value) => !value)
              }}
            >
              {t.edit}
            </Button>
          )}
          <Button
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
