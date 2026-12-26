import type { Locale } from '@/core/i18n/locales'
import type { CatalogueCard } from '../../application/catalogue'
import { catalogueMessages } from '../../catalogue-messages'
import { markdownText } from '../../domain/markdown'
import { tagPath } from '../../paths'
import { formatAverage, relativeTime } from '../format'
import { DeckCard } from './DeckCard'

/** At most this many characters of a description on a card (it shows two lines). */
const SUMMARY = 220
const summary = (description: string | null) => {
  const text = description ? markdownText(description) : ''
  return text.length > SUMMARY ? `${text.slice(0, SUMMARY - 1).trimEnd()}…` : text
}

/**
 * A catalogue deck as a card, the same on the catalogue and on the homepage: languages, « N notes »,
 * the last update relative to the server's `now` (« il y a 2 j »), the author's handle, and its tags
 * (each a link to its tag page).
 */
export function CatalogueDeckCard({
  locale,
  deck,
  now,
}: {
  locale: Locale
  deck: CatalogueCard
  now: Date
}) {
  const t = catalogueMessages[locale].catalogue
  return (
    <DeckCard
      href={deck.href}
      deckId={deck.deckId}
      name={deck.name}
      description={summary(deck.description) || null}
      icon={deck.icon}
      languages={deck.languages}
      pills={[
        t.notes(deck.notes),
        ...(deck.rating
          ? [t.rating(formatAverage(locale, deck.rating.average), deck.rating.count)]
          : []),
        ...(deck.followers >= 1 ? [t.followers(deck.followers)] : []),
        relativeTime(locale, deck.updatedAt, now) ?? t.justNow,
      ]}
      meta={`${t.by} ${deck.handle}${
        deck.authorDeleted ? ` (${catalogueMessages[locale].ratings.deleted})` : ''
      }`}
      tags={{
        listLabel: t.cardTags,
        items: deck.tags.map((tag) => ({ label: tag.label, href: tagPath(locale, tag.slug) })),
      }}
    />
  )
}
