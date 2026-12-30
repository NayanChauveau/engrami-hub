'use client'
import { zodResolver } from '@hookform/resolvers/zod'
import { useId, useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import type { Locale } from '@/core/i18n/locales'
import { Button } from '@ds/primitives/button'
import { Notice } from '@ds/primitives/feedback/Notice'
import { TextField } from '@ds/primitives/forms/TextField'
import { catalogueMessages } from '../catalogue-messages'
import { deckMessages, failureText } from '../messages'
import { failureOf, type ActionError, type CreateDeckResult, type Failure } from './results'
import { journeyEvent, trackJourney } from './journey'
import { tagErrorText } from './tag-errors'
import { isTagError, newDeckSchema, type NewDeckInput } from './tag-forms'
import { TagInput, type SuggestTags } from './TagInput'

type DeckIdError = 'invalid_deck_id' | 'deck_exists' | 'deck_limit' | 'no_handle'
const isDeckIdError = (error: unknown): error is DeckIdError =>
  error === 'invalid_deck_id' ||
  error === 'deck_exists' ||
  error === 'deck_limit' ||
  error === 'no_handle'
const isTagsError = (error: ActionError) =>
  error === 'invalid_tags' ||
  error === 'missing_tags' ||
  error === 'tag_banned' ||
  error === 'tags_full'

/**
 * Creates a deck from its `deck.id` and its first tags (1 to 5), then tells `onCreated` (the deck
 * has no token: its page links the repository, or creates a token on demand). The schema is the server action's (tag-forms.ts): a field it refuses
 * is marked and focused before any request; a refusal of the server is shown under its field.
 */
export function NewDeckForm({
  locale,
  create,
  onCreated,
  suggest,
}: {
  locale: Locale
  create: (input: NewDeckInput) => Promise<CreateDeckResult>
  onCreated: (deckId: string) => void
  /** The tag field's suggestions (the hub's endpoint by default). */
  suggest?: SuggestTags
}) {
  const messages = deckMessages[locale]
  const t = messages.space
  const tags = catalogueMessages[locale].tags
  const id = useId()
  const [failure, setFailure] = useState<Failure | null>(null)
  const form = useForm<NewDeckInput>({
    resolver: zodResolver(newDeckSchema),
    defaultValues: { deckId: '', tags: [] },
    shouldFocusError: true,
  })
  const { errors, isSubmitting } = form.formState
  const deckIdError = errors.deckId?.message
  const tagsError = errors.tags?.message

  const submit = form.handleSubmit(async (input) => {
    setFailure(null)
    try {
      const result = await create(input)
      if (result.ok) {
        form.reset()
        trackJourney(journeyEvent.deckCreated, { privateLocale: locale })
        onCreated(result.deckId)
      } else if (isDeckIdError(result.error))
        form.setError('deckId', { type: 'server', message: result.error }, { shouldFocus: true })
      else if (isTagsError(result.error))
        form.setError('tags', { type: 'server', message: result.error }, { shouldFocus: true })
      else setFailure(failureOf(result.error))
    } catch {
      setFailure('error')
    }
  })

  return (
    <form className="flex flex-col gap-6" noValidate onSubmit={(event) => void submit(event)}>
      <TextField
        id={`${id}-deck`}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        required
        maxLength={100}
        label={t.deckIdLabel}
        description={t.deckIdHint}
        {...(isDeckIdError(deckIdError) ? { error: t.createErrors[deckIdError] } : {})}
        {...form.register('deckId')}
      />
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
              tagsError
                ? tagErrorText(
                    locale,
                    isTagError(tagsError) ? tagsError : (tagsError as ActionError),
                  )
                : undefined
            }
            value={field.value}
            onChange={field.onChange}
            onBlur={field.onBlur}
            inputRef={field.ref}
            disabled={isSubmitting}
            {...(suggest ? { suggest } : {})}
          />
        )}
      />
      <div>
        <Button size="lg" type="submit" disabled={isSubmitting}>
          {isSubmitting ? messages.common.busy : t.newSubmit}
        </Button>
      </div>
      {failure && <Notice tone="error">{failureText(messages, failure)}</Notice>}
    </form>
  )
}
