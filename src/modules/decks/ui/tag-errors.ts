import type { Locale } from '@/core/i18n/locales'
import { catalogueMessages } from '../catalogue-messages'
import type { TagError } from '../domain/tags'
import { deckMessages } from '../messages'
import type { ActionError } from './results'

type TagErrors = (typeof catalogueMessages)['fr']['tags']['errors']
const own = (code: string, errors: TagErrors): code is Exclude<keyof TagErrors, 'other'> =>
  code !== 'other' && Object.hasOwn(errors, code)

/**
 * What a refused tag action, or a tag field, says: its own sentence (a rule of the tags, a field's
 * check), the common failure (session, maintenance, unexpected), or « reload the page ».
 */
export function tagErrorText(
  locale: Locale,
  error: ActionError | TagError | 'last_author_tag',
): string {
  const errors = catalogueMessages[locale].tags.errors
  const common = deckMessages[locale].common
  if (own(error, errors)) return errors[error]
  if (error === 'signed_out') return common.signedOut
  if (error === 'maintenance') return common.maintenance
  if (error === 'unexpected') return common.error
  return errors.other
}
