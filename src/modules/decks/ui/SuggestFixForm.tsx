'use client'
import Link from 'next/link'
import { useEffect, useId, useRef, useState } from 'react'
import type { Locale } from '@/core/i18n/locales'
import { Button } from '@ds/primitives/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@ds/primitives/field'
import { Notice } from '@ds/primitives/feedback/Notice'
import { Input } from '@ds/primitives/input'
import { NativeSelect, NativeSelectOption } from '@ds/primitives/native-select'
import { Textarea } from '@ds/primitives/textarea'
import { catalogueMessages } from '../catalogue-messages'
import { MAX_DESCRIBED, MAX_NAME, MAX_WHY } from '../domain/card-suggestion'
import {
  draftProblem,
  refusalField,
  suggestionInput,
  type EditKind,
  type SuggestFixDraft,
  type SuggestFixField,
  type SuggestionFormInput,
} from './suggest-fix-forms'
import type { SendSuggestionResult } from './results'

const focus =
  'outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'

/** A field of the note as the form needs it: how it is edited, and its visible text. */
export interface EditableField {
  name: string
  kind: EditKind
  /** The visible text (`undefined` for a rich field). */
  text?: string | undefined
}

type Messages = (typeof catalogueMessages)['fr']['suggestFix']

/** A refusal's sentence, in the learner's language. */
const sentence = (t: Messages, error: string): string =>
  Object.hasOwn(t.errors, error) ? t.errors[error as keyof Messages['errors']] : t.errors.other

/**
 * The form of one note: pick a field; a plain or formatted one opens its visible text to edit, a
 * rich one asks « Décrivez la correction »; then why and an optional display name. Every typed
 * value stays across a refusal, which is shown under its field (or as a whole). After the issue
 * exists, the thanks and its link (only a GitHub address) replace the form.
 */
export function SuggestFixForm({
  locale,
  handle,
  deckId,
  edition,
  guid,
  fields,
  send,
  searchHref,
}: {
  locale: Locale
  handle: string
  deckId: string
  edition: string
  guid: string
  fields: readonly EditableField[]
  send: (
    deck: { handle: string; deckId: string },
    input: SuggestionFormInput,
    locale: string,
  ) => Promise<SendSuggestionResult>
  /** The suggestion page without a note: « Chercher une autre note ». */
  searchHref: string
}) {
  const t = catalogueMessages[locale].suggestFix
  const id = useId()
  const [draft, setDraft] = useState<SuggestFixDraft>({
    field: '',
    text: '',
    described: '',
    why: '',
    name: '',
  })
  // What was typed for each field already left, by field name.
  const [kept, setKept] = useState<Readonly<Record<string, { text: string; described: string }>>>(
    {},
  )
  const [errors, setErrors] = useState<Partial<Record<SuggestFixField, string>>>({})
  const [failure, setFailure] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<{ issueUrl: string | null } | null>(null)
  const status = useRef<HTMLParagraphElement>(null)
  const textRef = useRef<HTMLTextAreaElement>(null)
  const describedRef = useRef<HTMLTextAreaElement>(null)
  const whyRef = useRef<HTMLTextAreaElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const chosen = fields.find((candidate) => candidate.name === draft.field)

  // The form is gone once sent: the focus goes to the thanks.
  useEffect(() => {
    if (done) status.current?.focus()
  }, [done])

  const pick = (name: string) => {
    const next = fields.find((candidate) => candidate.name === name)
    setErrors({})
    setFailure(null)
    // The text typed for the field being left is kept, and comes back with it; why and the name
    // stay as typed.
    const left = draft.field
    const restored = kept[name]
    if (left !== '') {
      setKept((current) => ({
        ...current,
        [left]: { text: draft.text, described: draft.described },
      }))
    }
    setDraft((current) => ({
      ...current,
      field: name,
      text: restored?.text ?? next?.text ?? '',
      described: restored?.described ?? '',
    }))
  }
  const set = (key: SuggestFixField, value: string) => {
    setDraft((current) => ({ ...current, [key]: value }))
    setErrors((current) => (current[key] ? { ...current, [key]: undefined } : current))
  }
  const refuse = (field: SuggestFixField | null, message: string) => {
    if (field === null) {
      setFailure(message)
      return
    }
    setErrors({ [field]: message })
    // The message is read, the focus goes to the box it is about (next frame: it is rendered).
    setTimeout(() => {
      const box = { text: textRef, described: describedRef, why: whyRef, name: nameRef }[field]
      box.current?.focus()
    }, 0)
  }

  const submit = async () => {
    if (!chosen) return
    setFailure(null)
    setErrors({})
    const problem = draftProblem(draft, chosen.kind, chosen.text)
    if (problem) {
      refuse(problem.field, sentence(t, problem.error))
      return
    }
    setBusy(true)
    try {
      const result = await send(
        { handle, deckId },
        suggestionInput(edition, guid, chosen.kind, draft),
        locale,
      )
      if (result.ok) setDone({ issueUrl: result.issueUrl })
      else refuse(refusalField(result.error, chosen.kind, draft), sentence(t, result.error))
    } catch {
      setFailure(t.errors.other)
    } finally {
      setBusy(false)
    }
  }

  if (done)
    return (
      <div className="flex flex-col gap-3">
        <p ref={status} tabIndex={-1} role="status" className="text-base font-medium outline-none">
          {t.thanks}
        </p>
        {done.issueUrl && (
          <p>
            <a
              href={done.issueUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={`inline-flex min-h-11 items-center rounded-lg text-brand underline-offset-2 hover:underline ${focus}`}
            >
              {t.issueLink} <span aria-hidden="true">↗</span>
            </a>
          </p>
        )}
        <p>
          <Link
            href={searchHref}
            className={`inline-flex min-h-11 items-center rounded-lg text-brand underline-offset-2 hover:underline ${focus}`}
          >
            {t.anotherNote}
          </Link>
        </p>
      </div>
    )

  const described = (name: SuggestFixField, hint: boolean) =>
    [hint ? `${id}-${name}-hint` : '', errors[name] ? `${id}-${name}-error` : '']
      .filter(Boolean)
      .join(' ') || undefined
  const error = (name: SuggestFixField) =>
    errors[name] ? <FieldError id={`${id}-${name}-error`}>{errors[name]}</FieldError> : null

  return (
    <form
      className="flex flex-col gap-5"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <Field>
        <FieldLabel htmlFor={`${id}-field`}>{t.field}</FieldLabel>
        <FieldDescription id={`${id}-field-hint`}>{t.fieldHint}</FieldDescription>
        <NativeSelect
          id={`${id}-field`}
          value={draft.field}
          aria-describedby={`${id}-field-hint`}
          onChange={(event) => {
            pick(event.target.value)
          }}
        >
          <NativeSelectOption value="" disabled>
            {t.fieldPlaceholder}
          </NativeSelectOption>
          {fields.map((field) => (
            <NativeSelectOption key={field.name} value={field.name}>
              {field.kind === 'rich' ? `${field.name} (${t.fieldRich})` : field.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </Field>

      {chosen && chosen.kind !== 'rich' && (
        <Field data-invalid={Boolean(errors.text)}>
          <FieldLabel htmlFor={`${id}-text`}>{t.text}</FieldLabel>
          <FieldDescription id={`${id}-text-hint`}>{t.textHint}</FieldDescription>
          <Textarea
            id={`${id}-text`}
            ref={textRef}
            value={draft.text}
            aria-required="true"
            aria-invalid={errors.text ? true : undefined}
            aria-describedby={described('text', true)}
            onChange={(event) => {
              set('text', event.target.value)
            }}
          />
          {error('text')}
        </Field>
      )}

      {chosen?.kind === 'rich' && (
        <Field data-invalid={Boolean(errors.described)}>
          <FieldLabel htmlFor={`${id}-described`}>{t.described}</FieldLabel>
          <FieldDescription id={`${id}-described-hint`}>{t.describedHint}</FieldDescription>
          <Textarea
            id={`${id}-described`}
            ref={describedRef}
            value={draft.described}
            maxLength={MAX_DESCRIBED}
            aria-required="true"
            aria-invalid={errors.described ? true : undefined}
            aria-describedby={described('described', true)}
            onChange={(event) => {
              set('described', event.target.value)
            }}
          />
          {error('described')}
        </Field>
      )}

      {chosen && (
        <>
          <Field data-invalid={Boolean(errors.why)}>
            <FieldLabel htmlFor={`${id}-why`}>{t.why}</FieldLabel>
            <FieldDescription id={`${id}-why-hint`}>{t.whyHint}</FieldDescription>
            <Textarea
              id={`${id}-why`}
              ref={whyRef}
              value={draft.why}
              maxLength={MAX_WHY}
              aria-invalid={errors.why ? true : undefined}
              aria-describedby={described('why', true)}
              onChange={(event) => {
                set('why', event.target.value)
              }}
            />
            {error('why')}
          </Field>
          <Field data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor={`${id}-name`}>{t.name}</FieldLabel>
            <FieldDescription id={`${id}-name-hint`}>{t.nameHint}</FieldDescription>
            <Input
              id={`${id}-name`}
              ref={nameRef}
              value={draft.name}
              maxLength={MAX_NAME}
              autoComplete="off"
              aria-invalid={errors.name ? true : undefined}
              aria-describedby={described('name', true)}
              onChange={(event) => {
                set('name', event.target.value)
              }}
            />
            {error('name')}
          </Field>
          {failure && <Notice tone="error">{failure}</Notice>}
          <div>
            <Button size="lg" type="submit" disabled={busy}>
              {busy ? t.sending : t.submit}
            </Button>
          </div>
        </>
      )}
    </form>
  )
}
