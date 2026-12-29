'use client'
import { useEffect, useId, useRef, useState } from 'react'
import type { Locale } from '@/core/i18n/locales'
import { Button } from '@ds/primitives/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@ds/primitives/field'
import { Notice } from '@ds/primitives/feedback/Notice'
import { Textarea } from '@ds/primitives/textarea'
import { catalogueMessages } from '../catalogue-messages'
import { MAX_REPORT_NOTE } from '../application/card-suggestions'
import type { SuggestionReportResult } from './results'

/**
 * The abuse report's form: an optional note (1,000 characters), « Signaler », then the thanks. The
 * token is the one of the link the visitor came by; the server checks it again.
 */
export function SuggestionReportForm({
  locale,
  id,
  token,
  report,
}: {
  locale: Locale
  id: number
  token: string
  report: (id: number, token: string, note: string) => Promise<SuggestionReportResult>
}) {
  const t = catalogueMessages[locale].suggestionReport
  const field = useId()
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const status = useRef<HTMLParagraphElement>(null)

  // The form is gone once sent: the focus goes to the confirmation line.
  useEffect(() => {
    if (done) status.current?.focus()
  }, [done])

  const submit = async () => {
    setFailure(null)
    setBusy(true)
    try {
      const result = await report(id, token, note)
      if (result.ok) setDone(true)
      else setFailure(result.error === 'unexpected' ? t.errors.other : t.errors[result.error])
    } catch {
      setFailure(t.errors.other)
    } finally {
      setBusy(false)
    }
  }

  if (done)
    return (
      <p ref={status} tabIndex={-1} role="status" className="text-base font-medium outline-none">
        {t.thanks}
      </p>
    )

  return (
    <form
      className="flex flex-col gap-4"
      noValidate
      aria-label={t.title}
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <Field>
        <FieldLabel htmlFor={`${field}-note`}>{t.note}</FieldLabel>
        <FieldDescription id={`${field}-note-hint`}>{t.noteHint}</FieldDescription>
        <Textarea
          id={`${field}-note`}
          name="note"
          maxLength={MAX_REPORT_NOTE}
          aria-describedby={`${field}-note-hint`}
          value={note}
          onChange={(event) => {
            setNote(event.target.value)
          }}
        />
        {failure === t.errors.too_long && <FieldError>{failure}</FieldError>}
      </Field>
      {failure && failure !== t.errors.too_long && <Notice tone="error">{failure}</Notice>}
      <div>
        <Button size="lg" type="submit" disabled={busy}>
          {busy ? t.sending : t.submit}
        </Button>
      </div>
    </form>
  )
}
