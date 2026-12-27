import '@/core/zod'
import { z } from 'zod'
import {
  deckReportFields,
  MAX_REPORT_CONTACT,
  MAX_REPORT_DETAILS,
  MAX_REPORT_WORK,
  cleanReportText,
  type DeckReportRefusal,
} from '../domain/deck-report'

/**
 * « Signaler ce deck »'s schema, shared by the form (react-hook-form's resolver) and its server
 * action (which parses its argument again: it comes from the network). It runs the domain's own
 * rules (deckReportFields): an issue's message is a refusal code, under the field it is about.
 */
export const deckReportSchema = z
  .object({
    reason: z.string(),
    work: z.string(),
    details: z.string(),
    contact: z.string(),
  })
  .superRefine((input, ctx) => {
    const checked = deckReportFields(input)
    if (!checked.ok)
      ctx.addIssue({
        code: 'custom',
        message: checked.error,
        path: [fieldOf(checked.error, input)],
      })
  })
export type DeckReportFormInput = z.infer<typeof deckReportSchema>
export type DeckReportField = keyof DeckReportFormInput

/** The field a refusal is about; « too long », the first field over its length. */
export function fieldOf(error: DeckReportRefusal, input: DeckReportFormInput): DeckReportField {
  if (error === 'invalid_reason') return 'reason'
  if (error === 'work_required') return 'work'
  if (error === 'details_required') return 'details'
  if (error === 'contact_required' || error === 'invalid_contact') return 'contact'
  if (input.reason === 'copyright' && cleanReportText(input.work).length > MAX_REPORT_WORK)
    return 'work'
  if (cleanReportText(input.details).length > MAX_REPORT_DETAILS) return 'details'
  return cleanReportText(input.contact).length > MAX_REPORT_CONTACT ? 'contact' : 'details'
}
