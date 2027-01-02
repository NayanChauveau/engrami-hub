import { notFound, redirect } from 'next/navigation'
import { signInPath } from '@/modules/accounts/paths'
import { deckMessages } from '../messages'
import {
  authorDeck,
  authorDeckStats,
  authorDeckSummaries,
  deckGithubLink,
  deckTags,
  DecksError,
  githubLinkingEnabled,
  pendingGithubPick,
} from '../server'
import {
  pickGithubRepositoryAction,
  regenerateTokenAction,
  revokeTokenAction,
  setAuthorTagsAction,
  startGithubLinkAction,
  unlinkGithubAction,
  updateRepositorySettingsAction,
} from './actions'
import { AuthorDeckView } from './AuthorDeckView'
import { authorDeckPath } from '../paths'
import { AuthorShell } from './AuthorShell'
import { githubNoticeOf } from './github-notice'
import { accountPage, authorMetadata } from './page-shell'
import { displayedCustomer, sitePayload } from './session'
import { statsOrNull } from './stats-or-null'

export const generateMetadata = authorMetadata<{ deckId: string }>(
  (locale, { deckId }) => `${deckId} · ${deckMessages[locale].space.title}`,
)

interface Props {
  params: Promise<{ locale: string; deckId: string }>
  /** `?github=` and `?state=`: the callback route's answer (never read for anything else). */
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}

/**
 * One deck of the author: its status, its tags (1 to 5, editable), the first-publish guide until a
 * version is received, its GitHub repository (link, publishing, suggestions), its editions and
 * received versions with their test address, its token outside GitHub (create, regenerate, revoke)
 * and the CI settings. Another author's deck is a 404.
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
    const github = githubLinkingEnabled()
      ? await githubSection(
          payload,
          customerId,
          deck.deckId,
          authorDeckPath(locale, deck.deckId),
          props.searchParams,
        )
      : undefined
    return (
      <AuthorShell locale={locale} current="decks">
        <AuthorDeckView
          locale={locale}
          // The hub's public address (`serverURL`): the editions' addresses and the badge.
          origin={payload.config.serverURL}
          handle={author.handle}
          deck={deck}
          summary={summary}
          editions={editions}
          stats={stats}
          regenerate={regenerateTokenAction}
          revoke={revokeTokenAction}
          tags={{ labels, save: setAuthorTagsAction }}
          github={github}
        />
      </AuthorShell>
    )
  })
}

/** « Dépôt GitHub »: the deck's link and settings, what the callback said, the repositories to pick from. */
async function githubSection(
  payload: Awaited<ReturnType<typeof sitePayload>>,
  customerId: number,
  deckId: string,
  deckPath: string,
  searchParams: Props['searchParams'],
) {
  const query = (await searchParams) ?? {}
  const flag = githubNoticeOf(query['github'])
  const state = typeof query['state'] === 'string' ? query['state'] : ''
  const link = await deckGithubLink(payload, customerId, deckId)
  const pending =
    flag === 'pick' && state ? await pendingGithubPick(payload, customerId, deckId, state) : null
  return {
    link: link && {
      owner: link.owner,
      name: link.name,
      broken: link.broken,
      publishing: link.publishing,
      suggestions: link.suggestions,
      publishBranch: link.publishBranch,
      publishWorkflow: link.publishWorkflow,
      lastVerifiedPublishAt: link.lastVerifiedPublishAt,
    },
    // A pick that is no longer good (used, expired) is an expired link, not a list to choose from.
    notice: flag === 'pick' && !pending ? ('error-state' as const) : flag,
    pick: pending && { state, repositories: pending.repositories },
    start: startGithubLinkAction,
    unlink: unlinkGithubAction,
    updateSettings: updateRepositorySettingsAction,
    choose: pickGithubRepositoryAction,
    deckPath: `${deckPath}?github=linked`,
  }
}
