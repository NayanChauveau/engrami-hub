import '@/core/zod'
import { z } from 'zod'
import {
  cleanText,
  MAX_RATING_TEXT,
  MAX_REPORT_NOTE,
  REPORT_REASONS,
  type RatingRefusal,
} from '../application/ratings'

/**
 * The rating forms' schemas, shared by the form (react-hook-form's resolver) and its server action
 * (which parses its argument again: it comes from the network). An issue's message is a refusal
 * code (`RatingRefusal`); the form shows its sentence in the visitor's language. The use cases keep
 * their own checks: these schemas only refuse earlier what they would refuse.
 */

/** A text as the use cases store it (cleanText) is at most `max` characters long. */
const text = (max: number) =>
  z.string().refine((value) => cleanText(value).length <= max, { message: 'too_long' })

/** « Votre avis »: 1 to 5 stars and an optional comment. */
export const ratingSchema = z.object({
  stars: z
    .number({ error: 'invalid_rating' })
    .int('invalid_rating')
    .min(1, 'invalid_rating')
    .max(5, 'invalid_rating'),
  body: text(MAX_RATING_TEXT),
})
export type RatingInput = z.infer<typeof ratingSchema>

/** The deck owner's answer to a rating: some text, at most the comment's length. */
export const answerSchema = z.object({
  text: z
    .string()
    .refine((value) => cleanText(value) !== '', { message: 'empty_answer' })
    .refine((value) => cleanText(value).length <= MAX_RATING_TEXT, { message: 'too_long' }),
})
export type AnswerInput = z.infer<typeof answerSchema>

/** « Signaler »: one of the reasons and an optional note. */
export const reportSchema = z.object({
  reason: z.enum(REPORT_REASONS, { message: 'invalid_reason' }),
  note: text(MAX_REPORT_NOTE),
})
export type ReportInput = z.infer<typeof reportSchema>

const refusals: readonly string[] = [
  'invalid_rating',
  'too_long',
  'empty_answer',
  'invalid_reason',
] satisfies RatingRefusal[]

/** The refusal a schema's error stands for: its first issue's code (else « invalid_rating »). */
export function refusalOf(error: z.ZodError): RatingRefusal {
  const message = error.issues[0]?.message
  return message !== undefined && refusals.includes(message)
    ? (message as RatingRefusal)
    : 'invalid_rating'
}
