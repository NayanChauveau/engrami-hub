'use client'
import { zodResolver } from '@hookform/resolvers/zod'
import { useId, useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import type { Locale } from '@/core/i18n/locales'
import { Button } from '@ds/primitives/button'
import { catalogueMessages } from '../catalogue-messages'
import { deckMessages } from '../messages'
import type { ActionError, TagResult } from './results'
import { tagErrorText } from './tag-errors'
import { authorTagsSchema, isTagError, type AuthorTagsInput } from './tag-forms'
import { TagInput, type SuggestTags } from './TagInput'

/**
 * The author's tags of one of their decks (1 to 5), edited in the author space. Saved as a whole
 * (the use case replaces them); the page shows the new ones once the server answered. A refusal
 * is shown under the field, which takes the focus.
 */
export function AuthorTagsForm({
  locale,
  deckId,
  initial,
  save,
  suggest,
}: {
  locale: Locale
  deckId: string
  /** The author's current tags, by label. */
  initial: readonly string[]
  save: (deckId: string, input: AuthorTagsInput) => Promise<TagResult>
  suggest?: SuggestTags
}) {
  const messages = deckMessages[locale]
  const t = messages.deck
  const tags = catalogueMessages[locale].tags
  const id = useId()
  const [saved, setSaved] = useState(false)
  const form = useForm<AuthorTagsInput>({
    resolver: zodResolver(authorTagsSchema),
    defaultValues: { tags: [...initial] },
    shouldFocusError: true,
  })
  const { errors, isSubmitting } = form.formState
  const error = errors.tags?.message
  const submit = form.handleSubmit(async (input) => {
    setSaved(false)
    try {
      const result = await save(deckId, input)
      if (result.ok) setSaved(true)
      else form.setError('tags', { type: 'server', message: result.error }, { shouldFocus: true })
    } catch {
      form.setError('tags', { type: 'server', message: 'unexpected' }, { shouldFocus: true })
    }
  })
  return (
    <form className="flex flex-col gap-4" noValidate onSubmit={(event) => void submit(event)}>
      <Controller
        control={form.control}
        name="tags"
        render={({ field }) => (
          <TagInput
            locale={locale}
            id={`${id}-tags`}
            name={field.name}
            label={tags.inputLabel}
            description={tags.inputHint}
            error={
              error
                ? tagErrorText(locale, isTagError(error) ? error : (error as ActionError))
                : undefined
            }
            value={field.value}
            onChange={(next) => {
              setSaved(false)
              field.onChange(next)
            }}
            onBlur={field.onBlur}
            inputRef={field.ref}
            disabled={isSubmitting}
            {...(suggest ? { suggest } : {})}
          />
        )}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button size="lg" type="submit" disabled={isSubmitting}>
          {isSubmitting ? messages.common.busy : t.tagsSave}
        </Button>
        <p role="status" className="text-sm empty:hidden">
          {saved ? t.tagsSaved : null}
        </p>
      </div>
    </form>
  )
}
