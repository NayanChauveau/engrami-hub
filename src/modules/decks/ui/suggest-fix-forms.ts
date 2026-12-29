import '@/core/zod'
import { z } from 'zod'
import { MAX_DESCRIBED, MAX_NAME, MAX_WHY } from '../domain/card-suggestion'
import { MAX_FIELD_TEXT } from '../domain/visible-text'

/**
 * « Suggérer une correction »: what the form sends and the server action parses again (its argument
 * comes from the network). The bounds here only keep a request small; the domain's own rules
 * (domain/card-suggestion.ts) answer with a refusal the form shows under its field.
 */
export const suggestionSchema = z.object({
  edition: z.string().min(1).max(100),
  guid: z.string().min(1).max(500),
  field: z.string().min(1).max(500),
  /** A plain or formatted field's proposed visible text. */
  text: z
    .string()
    .max(MAX_FIELD_TEXT * 2)
    .optional(),
  /** A rich field's description of the fix. */
  described: z
    .string()
    .max(MAX_DESCRIBED * 2)
    .optional(),
  why: z
    .string()
    .max(MAX_WHY * 2)
    .optional(),
  name: z
    .string()
    .max(MAX_NAME * 2)
    .optional(),
})
export type SuggestionFormInput = z.infer<typeof suggestionSchema>

/** What a learner typed: every box of the form, kept as typed across a refusal. */
export interface SuggestFixDraft {
  field: string
  text: string
  described: string
  why: string
  name: string
}

export type SuggestFixField = 'text' | 'described' | 'why' | 'name'

/** How a field can be edited: `rich` is described, not edited. */
export type EditKind = 'plain' | 'formatted' | 'rich'

/** The field of the form a refusal is about; null when it concerns the form as a whole. */
export function refusalField(
  error: string,
  kind: EditKind,
  draft: SuggestFixDraft,
): SuggestFixField | null {
  const main: SuggestFixField = kind === 'rich' ? 'described' : 'text'
  if (error === 'empty' || error === 'unchanged' || error === 'unknown_media') return main
  if (error !== 'too_long') return null
  if (draft.name.trim().length > MAX_NAME) return 'name'
  if (draft.why.trim().length > MAX_WHY) return 'why'
  return main
}

/**
 * What the form can see wrong before any request: an empty or unchanged text, or a text too long.
 * `current` is the field's visible text (undefined for a rich field).
 */
export function draftProblem(
  draft: SuggestFixDraft,
  kind: EditKind,
  current: string | undefined,
): { error: 'empty' | 'unchanged' | 'too_long'; field: SuggestFixField } | null {
  if (kind === 'rich') {
    if (draft.described.trim() === '') return { error: 'empty', field: 'described' }
  } else {
    const text = draft.text.replace(/\r\n?/g, '\n')
    if (text.trim() === '') return { error: 'empty', field: 'text' }
    if (text === current) return { error: 'unchanged', field: 'text' }
  }
  if (draft.name.trim().length > MAX_NAME) return { error: 'too_long', field: 'name' }
  if (draft.why.trim().length > MAX_WHY) return { error: 'too_long', field: 'why' }
  if (kind === 'rich' && draft.described.length > MAX_DESCRIBED) {
    return { error: 'too_long', field: 'described' }
  }
  if (kind !== 'rich' && draft.text.length > MAX_FIELD_TEXT) {
    return { error: 'too_long', field: 'text' }
  }
  return null
}

/** The request for a draft: the visible text for an editable field, the description for a rich one. */
export function suggestionInput(
  edition: string,
  guid: string,
  kind: EditKind,
  draft: SuggestFixDraft,
): SuggestionFormInput {
  return {
    edition,
    guid,
    field: draft.field,
    ...(kind === 'rich' ? { described: draft.described } : { text: draft.text }),
    why: draft.why,
    name: draft.name,
  }
}
