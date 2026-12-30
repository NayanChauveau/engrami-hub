import { guidePath, learnerGuideSlug } from '@/core/i18n/guide'
import { deckPagePath } from './domain/serving'
/** The author space, under the account pages of the `accounts` module (same path in both languages). */
export const authorSpacePath = (locale: string) => `/${locale}/compte/decks`
export const authorDeckPath = (locale: string, deckId: string) =>
  `${authorSpacePath(locale)}/${encodeURIComponent(deckId)}`

/**
 * The query parameter « Se connecter pour suivre » comes back to the deck page with
 * (`?suivre=1`): the page follows the edition on arrival.
 */
export const FOLLOW_ON_ARRIVAL = 'suivre'

/** The public catalogue (same path in both languages). */
export const cataloguePath = (locale: string) => `/${locale}/decks`
/** A tag's page: the catalogue filtered on the tag (`/{locale}/decks/tag/<slug>`). */
export const tagPath = (locale: string, slug: string) =>
  `${cataloguePath(locale)}/tag/${encodeURIComponent(slug)}`
/** A deck's public page: `/{locale}/d/<handle>/<deck-id>`. */
export { deckPagePath }

/**
 * A deck's suggestion page (« Suggérer une correction »): `/{locale}/d/<handle>/<deck-id>/corriger`
 * for an edition, and for one note when its guid is given (the direct address of a note).
 */
export const suggestFixPath = (
  locale: string,
  handle: string,
  deckId: string,
  edition: string,
  guid?: string,
) =>
  `${deckPagePath(locale, handle, deckId)}/corriger?edition=${encodeURIComponent(edition)}${
    guid === undefined ? '' : `&note=${encodeURIComponent(guid)}`
  }`

/** The author guide (the site's « Guide » section): its addresses live in the core, shared with the site. */
export { guidePath, publishGuidePath } from '@/core/i18n/guide'

export const devicesPath = (locale: string) => `/${locale}/compte/appareils`
/** The visitor's followed decks (« Decks suivis »). */
export const followsPath = (locale: string) => `/${locale}/compte/suivis`
export const authorizeDevicePath = (locale: string, code?: string) =>
  `/${locale}/anki/autoriser${code ? `?code=${encodeURIComponent(code)}` : ''}`

/** The guide's « Connecter Anki à votre compte » section (« Connecter Anki » on a deck page). */
export const connectAnkiGuidePath = (locale: 'fr' | 'en') =>
  `${guidePath(locale, learnerGuideSlug[locale])}#${
    locale === 'fr' ? 'connecter-anki-a-votre-compte' : 'connect-anki-to-your-account'
  }`
