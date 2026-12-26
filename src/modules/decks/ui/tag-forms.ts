import '@/core/zod'
import { z } from 'zod'
import { tagSlug, validateAuthorTags, type TagError } from '../domain/tags'

/**
 * The tag forms' schemas, one per form, shared by the form (react-hook-form's resolver) and its
 * server action (which parses its argument again: it comes from the network). An issue's message
 * is a code (`TagError`, `invalid_deck_id`); the form shows its sentence in the visitor's language.
 */

/** The author's tags: 1 to 5 labels whose slugs are valid (the domain's rule). */
const authorTags = z.array(z.string().max(200)).superRefine((labels, context) => {
  const valid = validateAuthorTags(labels)
  if (!valid.ok) context.addIssue({ code: 'custom', message: valid.error })
})

/** « + Nouveau deck »: its `deck.id` and its first tags. */
export const newDeckSchema = z.object({
  deckId: z.string().trim().min(1, 'invalid_deck_id').max(100, 'invalid_deck_id'),
  tags: authorTags,
})
export type NewDeckInput = z.infer<typeof newDeckSchema>

/** The author space's tag editing. */
export const authorTagsSchema = z.object({ tags: authorTags })
export type AuthorTagsInput = z.infer<typeof authorTagsSchema>

/** A follower's « Suggest a tag »: one label whose slug is valid. */
export const proposeTagSchema = z.object({
  label: z
    .string()
    .max(200, 'too_long')
    .superRefine((label, context) => {
      const slug = tagSlug(label)
      if (!slug.ok)
        context.addIssue({ code: 'custom', message: label.trim() ? slug.error : 'too_few' })
    }),
})
export type ProposeTagInput = z.infer<typeof proposeTagSchema>

/** Whether a schema issue's code is a tag rule's (the others: `invalid_deck_id`). */
export const isTagError = (code: unknown): code is TagError =>
  code === 'too_short' ||
  code === 'too_long' ||
  code === 'invalid' ||
  code === 'too_few' ||
  code === 'too_many'
