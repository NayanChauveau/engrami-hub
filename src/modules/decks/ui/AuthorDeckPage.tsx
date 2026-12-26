import { notFound, redirect } from 'next/navigation'
import { signInPath } from '@/modules/accounts/paths'
import { deckMessages } from '../messages'
import { authorDeck, authorDeckStats, authorDeckSummaries, deckTags, DecksError } from '../server'
import { regenerateTokenAction, revokeTokenAction, setAuthorTagsAction } from './actions'
import { AuthorDeckView } from './AuthorDeckView'
import { AuthorShell } from './AuthorShell'
import { accountPage, authorMetadata } from './page-shell'
import { displayedCustomer, sitePayload } from './session'
import { statsOrNull } from './stats-or-null'

export const generateMetadata = authorMetadata<{ deckId: string }>(
  (locale, { deckId }) => `${deckId} · ${deckMessages[locale].space.title}`,
)

interface Props {
  params: Promise<{ locale: string; deckId: string }>
}

/**
 * One deck of the author: its status, its tags (1 to 5, editable), the first-publish guide until a version is received, its
 * editions and received versions with their test address, its token (regenerate, revoke) and the
 * CI settings. Another author's deck is a 404.
 */
export default async function AuthorDeckPage(props: Props) {
  return accountPage(props, async (locale) => {
    const payload = await sitePayload()
    const customerId = await displayedCustomer(payload)
    if (customerId === null) redirect(signInPath(locale))
    const { deckId } = await props.params
    const { author, deck, editions } = await authorDeck(payload, customerId, deckId).catch(
      (error: unknown) => {
        if (error instanceof DecksError && error.code === 'not_found') notFound()
        throw error
      },
    )
    const [summary] = await authorDeckSummaries(payload, [deck], locale)
    if (!summary) notFound()
    const stats =
      deck.status !== 'hidden' && editions.some((edition) => edition.versions.length > 0)
        ? await statsOrNull(() => authorDeckStats(payload, customerId, deck.deckId))
        : null
    const shown = await deckTags(payload).tagsOf(customerId, deck.deckId)
    const labels = shown.filter((one) => one.source === 'author').map((one) => one.tag.label)
    return (
      <AuthorShell locale={locale} current="decks">
        <AuthorDeckView
          locale={locale}
          // The hub's public address (`serverURL`): the value of ENGRAMI_HUB_URL.
          origin={payload.config.serverURL}
          handle={author.handle}
          deck={deck}
          summary={summary}
          editions={editions}
          stats={stats}
          regenerate={regenerateTokenAction}
          revoke={revokeTokenAction}
          tags={{ labels, save: setAuthorTagsAction }}
        />
      </AuthorShell>
    )
  })
}
