'use client'
import { useEffect, useId, useRef, useState, useTransition } from 'react'
import type { Locale } from '@/core/i18n/locales'
import { Button } from '@ds/primitives/button'
import { Field, FieldLabel } from '@ds/primitives/field'
import { Notice } from '@ds/primitives/feedback/Notice'
import { NativeSelect, NativeSelectOption } from '@ds/primitives/native-select'
import { Textarea } from '@ds/primitives/textarea'
import { MAX_REPORT_NOTE, REPORT_REASONS } from '../application/ratings'
import { catalogueMessages } from '../catalogue-messages'
import { ratingErrorText } from './rating-errors'
import type { RatingResult } from './results'

const focus = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'

/** « Signaler » on a rating: a reason, an optional note, then « Signalé, merci. ». */
export function RatingReportForm({
  locale,
  rating,
  handle,
  reported,
  report,
}: {
  locale: Locale
  rating: number
  handle: string
  /** Already reported (the refreshed page): same confirmation, in the same element that holds the focus. */
  reported: boolean
  report: (rating: number, reason: string, note: string) => Promise<RatingResult>
}) {
  const t = catalogueMessages[locale].ratings
  const id = useId()
  const [reason, setReason] = useState<string>(REPORT_REASONS[0])
  const [note, setNote] = useState('')
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, startTransition] = useTransition()
  const status = useRef<HTMLParagraphElement>(null)

  // The form is gone once reported: the focus goes to the confirmation line.
  useEffect(() => {
    if (done) status.current?.focus()
  }, [done])

  if (done || reported) {
    return (
      <p
        ref={status}
        tabIndex={-1}
        role="status"
        className="text-sm text-muted-foreground outline-none"
      >
        {t.reported}
      </p>
    )
  }
  return (
    <details className="text-sm">
      <summary
        aria-label={t.reportLabel(handle)}
        className={`inline-flex min-h-9 cursor-pointer items-center rounded-lg text-muted-foreground hover:text-brand ${focus}`}
      >
        {t.report}
      </summary>
      <form
        className="mt-2 flex flex-col gap-3"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          startTransition(async () => {
            setError(null)
            try {
              const result = await report(rating, reason, note)
              if (result.ok) setDone(true)
              else setError(ratingErrorText(locale, result.error))
            } catch {
              setError(ratingErrorText(locale, 'unexpected'))
            }
          })
        }}
      >
        <Field>
          <FieldLabel htmlFor={`${id}-reason`}>{t.reportReason}</FieldLabel>
          <NativeSelect
            id={`${id}-reason`}
            name="reason"
            value={reason}
            onChange={(event) => {
              setReason(event.target.value)
            }}
          >
            {REPORT_REASONS.map((value) => (
              <NativeSelectOption key={value} value={value}>
                {t.reasons[value]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-note`}>{t.reportNote}</FieldLabel>
          <Textarea
            id={`${id}-note`}
            name="note"
            maxLength={MAX_REPORT_NOTE}
            value={note}
            onChange={(event) => {
              setNote(event.target.value)
            }}
          />
        </Field>
        {error && <Notice tone="error">{error}</Notice>}
        <div>
          <Button type="submit" disabled={busy}>
            {t.reportSubmit}
          </Button>
        </div>
      </form>
    </details>
  )
}
