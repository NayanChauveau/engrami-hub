import type { Locale } from '@/core/i18n/locales'
import { catalogueMessages } from '../catalogue-messages'
import { deckMessages } from '../messages'
import type { ActionError } from './results'

/** What a refused rating action says: its own sentence, the common failure, or « reload the page ». */
export function ratingErrorText(locale: Locale, error: ActionError): string {
  const t = catalogueMessages[locale].ratings.errors
  const common = deckMessages[locale].common
  if (error === 'invalid_rating' || error === 'too_long') return t[error]
  if (error === 'empty_answer' || error === 'rate_limited') return t[error]
  if (error === 'signed_out') return common.signedOut
  if (error === 'maintenance') return common.maintenance
  if (error === 'unexpected') return common.error
  return t.other
}
