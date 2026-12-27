'use client'
import { zodResolver } from '@hookform/resolvers/zod'
import Link from 'next/link'
import { useEffect, useId, useRef, useState } from 'react'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { useFieldFocus } from '@/core/forms/field-focus'
import { attachServerError, type ServerFieldErrors } from '@/core/forms/server-errors'
import { legalPath } from '@/core/i18n/legal'
import type { Locale } from '@/core/i18n/locales'
import { Button } from '@ds/primitives/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@ds/primitives/field'
import { Notice } from '@ds/primitives/feedback/Notice'
import { Input } from '@ds/primitives/input'
import { NativeSelect, NativeSelectOption } from '@ds/primitives/native-select'
import { Textarea } from '@ds/primitives/textarea'
import { catalogueMessages } from '../catalogue-messages'
import {
  DECK_REPORT_REASONS,
  MAX_REPORT_CONTACT,
  MAX_REPORT_DETAILS,
  MAX_REPORT_WORK,
} from '../domain/deck-report'
import {
  deckReportSchema,
  type DeckReportField,
  type DeckReportFormInput,
} from './deck-report-forms'
import type { DeckReportResult } from './results'

const focus =
  'outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'
const order: readonly DeckReportField[] = ['reason', 'work', 'details', 'contact']

type Messages = (typeof catalogueMessages)['fr']['deckReport']

/** The refusals shown under a field, in the visitor's language. */
const fieldErrors = (t: Messages): ServerFieldErrors<DeckReportFormInput> => ({
  invalid_reason: { field: 'reason', message: t.errors.invalid_reason },
  work_required: { field: 'work', message: t.errors.work_required },
  contact_required: { field: 'contact', message: t.errors.contact_required },
  invalid_contact: { field: 'contact', message: t.errors.invalid_contact },
  details_required: { field: 'details', message: t.errors.details_required },
})

/** A schema issue's code as its sentence (a server error already carries its sentence). */
const sentence = (t: Messages, message: string | undefined) =>
  message === undefined
    ? undefined
    : ((Reflect.get(t.errors, message) as string | undefined) ?? message)

/**
 * « Signaler ce deck », under the deck's facts: a reason; for copyright the work and an address
 * to answer; details; then « Signalement envoyé ». No account needed. The schema is the server
 * action's (deck-report-forms.ts, the domain's rules), so a missing field is marked and focused
 * before any request.
 */
export function DeckReportForm({
  locale,
  deck,
  report,
}: {
  locale: Locale
  deck: number
  report: (deck: number, input: DeckReportFormInput) => Promise<DeckReportResult>
}) {
  const t = catalogueMessages[locale].deckReport
  const id = useId()
  const [done, setDone] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const form = useForm<DeckReportFormInput>({
    resolver: zodResolver(deckReportSchema),
    defaultValues: { reason: DECK_REPORT_REASONS[0], work: '', details: '', contact: '' },
    mode: 'onTouched',
    shouldFocusError: false,
  })
  const { errors, isSubmitting } = form.formState
  const { onInvalid, focusWhenFree } = useFieldFocus<DeckReportFormInput>({
    order,
    setFocus: form.setFocus,
    busy: isSubmitting,
  })
  const reason = useWatch({ control: form.control, name: 'reason' })
  const copyright = reason === 'copyright'
  const status = useRef<HTMLParagraphElement>(null)

  // The form is gone once sent: the focus goes to the confirmation line.
  useEffect(() => {
    if (done) status.current?.focus()
  }, [done])

  const submit = form.handleSubmit(async (input) => {
    setFailure(null)
    try {
      const result = await report(deck, input)
      if (result.ok) setDone(true)
      else if (result.error === 'too_long')
        form.setError('details', { type: 'server', message: t.errors.too_long })
      else if (
        !attachServerError(result.error, fieldErrors(t), {
          setError: form.setError,
          focus: focusWhenFree,
        })
      )
        setFailure(
          result.error === 'rate_limited' || result.error === 'not_found'
            ? t.errors[result.error]
            : t.errors.other,
        )
    } catch {
      setFailure(t.errors.other)
    }
  }, onInvalid)

  if (done)
    return (
      <p
        ref={status}
        tabIndex={-1}
        role="status"
        className="text-sm text-muted-foreground outline-none"
      >
        {t.sent}
      </p>
    )

  const described = (name: DeckReportField, hint: boolean) =>
    [hint ? `${id}-${name}-hint` : '', errors[name] ? `${id}-${name}-error` : '']
      .filter(Boolean)
      .join(' ') || undefined
  const error = (name: DeckReportField) => {
    const text = sentence(t, errors[name]?.message)
    return text ? <FieldError id={`${id}-${name}-error`}>{text}</FieldError> : null
  }

  return (
    <details className="text-sm">
      <summary
        className={`inline-flex min-h-9 cursor-pointer items-center rounded-lg text-muted-foreground hover:text-brand ${focus}`}
      >
        {t.open}
      </summary>
      <form
        className="mt-3 flex flex-col gap-4"
        noValidate
        aria-label={t.open}
        onSubmit={(event) => void submit(event)}
      >
        <p className="text-muted-foreground">{t.intro}</p>
        <Controller
          control={form.control}
          name="reason"
          render={({ field }) => (
            <Field data-invalid={Boolean(errors.reason)}>
              <FieldLabel htmlFor={`${id}-reason`}>{t.reason}</FieldLabel>
              <NativeSelect
                id={`${id}-reason`}
                ref={field.ref}
                name={field.name}
                value={field.value}
                aria-invalid={errors.reason ? true : undefined}
                aria-describedby={described('reason', false)}
                onBlur={field.onBlur}
                onChange={(event) => {
                  field.onChange(event.target.value)
                }}
              >
                {DECK_REPORT_REASONS.map((value) => (
                  <NativeSelectOption key={value} value={value}>
                    {t.reasons[value]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              {error('reason')}
            </Field>
          )}
        />
        {copyright && (
          <Field data-invalid={Boolean(errors.work)}>
            <FieldLabel htmlFor={`${id}-work`}>{t.work}</FieldLabel>
            <FieldDescription id={`${id}-work-hint`}>{t.workHint}</FieldDescription>
            <Input
              id={`${id}-work`}
              maxLength={MAX_REPORT_WORK}
              aria-required="true"
              aria-invalid={errors.work ? true : undefined}
              aria-describedby={described('work', true)}
              {...form.register('work')}
            />
            {error('work')}
          </Field>
        )}
        <Field data-invalid={Boolean(errors.details)}>
          <FieldLabel htmlFor={`${id}-details`}>
            {reason === 'other' ? t.details : t.detailsOptional}
          </FieldLabel>
          <FieldDescription id={`${id}-details-hint`}>{t.detailsHint}</FieldDescription>
          <Textarea
            id={`${id}-details`}
            maxLength={MAX_REPORT_DETAILS}
            aria-required={reason === 'other' ? true : undefined}
            aria-invalid={errors.details ? true : undefined}
            aria-describedby={described('details', true)}
            {...form.register('details')}
          />
          {error('details')}
        </Field>
        <Field data-invalid={Boolean(errors.contact)}>
          <FieldLabel htmlFor={`${id}-contact`}>
            {copyright ? t.contact : t.contactOptional}
          </FieldLabel>
          <FieldDescription id={`${id}-contact-hint`}>{t.contactHint}</FieldDescription>
          <Input
            id={`${id}-contact`}
            type="email"
            autoComplete="email"
            maxLength={MAX_REPORT_CONTACT}
            aria-required={copyright ? true : undefined}
            aria-invalid={errors.contact ? true : undefined}
            aria-describedby={described('contact', true)}
            {...form.register('contact')}
          />
          {error('contact')}
        </Field>
        {failure && <Notice tone="error">{failure}</Notice>}
        <p className="text-muted-foreground">
          {t.goodFaith}{' '}
          <Link
            href={legalPath(locale, 'terms')}
            className={`text-brand underline-offset-2 hover:underline ${focus}`}
          >
            {t.procedure}
          </Link>
        </p>
        <div>
          <Button size="lg" type="submit" disabled={isSubmitting}>
            {t.submit}
          </Button>
        </div>
      </form>
    </details>
  )
}
