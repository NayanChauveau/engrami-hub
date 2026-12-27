'use client'
import { zodResolver } from '@hookform/resolvers/zod'
import { useEffect, useId, useRef, useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import type { Locale } from '@/core/i18n/locales'
import { Button } from '@ds/primitives/button'
import { Field, FieldError, FieldLabel } from '@ds/primitives/field'
import { Notice } from '@ds/primitives/feedback/Notice'
import { NativeSelect, NativeSelectOption } from '@ds/primitives/native-select'
import { Textarea } from '@ds/primitives/textarea'
import { MAX_REPORT_NOTE, REPORT_REASONS } from '../application/ratings'
import { catalogueMessages } from '../catalogue-messages'
import { ratingErrorText } from './rating-errors'
import { reportSchema, type ReportInput } from './rating-forms'
import type { ActionError, RatingResult } from './results'

const focus =
  'outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'

/**
 * « Signaler » on a rating: a reason, an optional note, then « Signalé, merci. ». The schema is
 * the server action's (rating-forms.ts): a note too long is marked and focused before any request.
 */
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
  report: (rating: number, input: ReportInput) => Promise<RatingResult>
}) {
  const t = catalogueMessages[locale].ratings
  const id = useId()
  const [done, setDone] = useState(false)
  const [failure, setFailure] = useState<ActionError | null>(null)
  const form = useForm<ReportInput>({
    resolver: zodResolver(reportSchema),
    defaultValues: { reason: REPORT_REASONS[0], note: '' },
    shouldFocusError: true,
  })
  const { errors, isSubmitting } = form.formState
  const reasonError = errors.reason?.message
  const noteError = errors.note?.message
  const status = useRef<HTMLParagraphElement>(null)

  // The form is gone once reported: the focus goes to the confirmation line.
  useEffect(() => {
    if (done) status.current?.focus()
  }, [done])

  const submit = form.handleSubmit(async (input) => {
    setFailure(null)
    try {
      const result = await report(rating, input)
      if (result.ok) setDone(true)
      else if (result.error === 'too_long')
        form.setError('note', { type: 'server', message: result.error }, { shouldFocus: true })
      else if (result.error === 'invalid_reason')
        form.setError('reason', { type: 'server', message: result.error }, { shouldFocus: true })
      else setFailure(result.error)
    } catch {
      setFailure('unexpected')
    }
  })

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
        onSubmit={(event) => void submit(event)}
      >
        <Controller
          control={form.control}
          name="reason"
          render={({ field }) => (
            <Field data-invalid={Boolean(reasonError)}>
              <FieldLabel htmlFor={`${id}-reason`}>{t.reportReason}</FieldLabel>
              <NativeSelect
                id={`${id}-reason`}
                ref={field.ref}
                name={field.name}
                value={field.value}
                aria-invalid={reasonError ? true : undefined}
                aria-describedby={reasonError ? `${id}-reason-error` : undefined}
                onBlur={field.onBlur}
                onChange={(event) => {
                  field.onChange(event.target.value)
                }}
              >
                {REPORT_REASONS.map((value) => (
                  <NativeSelectOption key={value} value={value}>
                    {t.reasons[value]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              {reasonError && (
                <FieldError id={`${id}-reason-error`}>
                  {ratingErrorText(locale, reasonError as ActionError)}
                </FieldError>
              )}
            </Field>
          )}
        />
        <Field data-invalid={Boolean(noteError)}>
          <FieldLabel htmlFor={`${id}-note`}>{t.reportNote}</FieldLabel>
          <Textarea
            id={`${id}-note`}
            maxLength={MAX_REPORT_NOTE}
            aria-invalid={noteError ? true : undefined}
            aria-describedby={noteError ? `${id}-note-error` : undefined}
            {...form.register('note')}
          />
          {noteError && (
            <FieldError id={`${id}-note-error`}>
              {ratingErrorText(locale, noteError as ActionError)}
            </FieldError>
          )}
        </Field>
        {failure && <Notice tone="error">{ratingErrorText(locale, failure)}</Notice>}
        <div>
          <Button size="lg" type="submit" disabled={isSubmitting}>
            {t.reportSubmit}
          </Button>
        </div>
      </form>
    </details>
  )
}
