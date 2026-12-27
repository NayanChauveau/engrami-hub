import type { Locale } from './locales'

/** « Utiliser Engrami »: the learners' page (install the add-on, connect Anki, follow a deck). */
export const learnerGuideSlug: Record<Locale, string> = {
  fr: 'utiliser-engrami',
  en: 'using-engrami',
}

/** « Notre philosophie »: why decks are built on the computer and Anki is kept for reviewing. */
export const philosophyGuideSlug: Record<Locale, string> = {
  fr: 'notre-philosophie',
  en: 'our-philosophy',
}

/**
 * The pages of the guide (src/site/guide, content/guide/<locale>/<slug>.md), in the order of its
 * table of contents: the learners' page first, then the authors' ones; the same page's slug in each
 * language. The one source of the guide's addresses, for the site's header and the decks module.
 */
export const guideSlugs: readonly Record<Locale, string>[] = [
  learnerGuideSlug,
  { fr: 'comment-ca-marche', en: 'how-it-works' },
  philosophyGuideSlug,
  { fr: 'publier-avec-github', en: 'publish-with-github' },
  { fr: 'publier-sans-github', en: 'publish-without-github' },
  { fr: 'ecrire-un-deck-avec-une-ia', en: 'writing-a-deck-with-ai' },
  { fr: 'format', en: 'format' },
]

/** The guide's home (`slug` absent) or one of its pages. */
export const guidePath = (locale: Locale, slug?: string) =>
  slug ? `/${locale}/guide/${slug}` : `/${locale}/guide`

/** « Publier avec GitHub, pas à pas »: where « Publier un deck » leads. */
export const publishGuidePath = (locale: Locale) =>
  guidePath(locale, locale === 'fr' ? 'publier-avec-github' : 'publish-with-github')
