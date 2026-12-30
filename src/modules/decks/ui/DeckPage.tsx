import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { moderatorFrom } from '../adapters/payload/access'
import { cache } from 'react'
import { catalogueMessages } from '../catalogue-messages'
import { markdownText } from '../domain/markdown'
import { deckPagePath, FOLLOW_ON_ARRIVAL, suggestFixPath } from '../paths'
import { signInPath } from '@/modules/accounts/paths'
import {
  deckPage,
  deckTags,
  deckTakesSuggestions,
  isFollowing,
  listDevices,
  ratingsPage,
} from '../server'
import {
  acceptTagAction,
  ankiConnectedAction,
  answerRatingAction,
  chooseHandleAction,
  deleteRatingAction,
  deleteRatingAnswerAction,
  followEditionAction,
  proposeTagAction,
  rejectTagAction,
  removeTagAction,
  reportDeckAction,
  reportRatingAction,
  saveRatingAction,
  unfollowEditionAction,
  withdrawTagAction,
} from './actions'
import type { FollowStatus } from './FollowButton'
import { DeckView } from './DeckView'
import { param, publicMetadata, publicPage } from './public-shell'
import { displayedCustomer, sitePayload } from './session'

interface Props {
  params: Promise<{ locale: string; handle: string; deck: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

/** One request's deck page, shared by the metadata and the page. */
const load = cache(
  async (locale: string, handle: string, deckId: string, edition: string | undefined) => {
    const payload = await sitePayload()
    return deckPage(payload, {
      handle,
      deckId,
      edition,
      locale,
      // Read only for a pending deck, which only its author and the administrators may see.
      viewer: () => displayedCustomer(payload),
      moderator: async () => moderatorFrom(payload, (await headers()).get('cookie')),
    })
  },
)

const decode = (segment: string) => {
  try {
    return decodeURIComponent(segment)
  } catch {
    return ''
  }
}

export async function generateMetadata({ params, searchParams }: Props) {
  const { locale, handle, deck } = await params
  const edition = param((await searchParams)['edition'])
  return publicMetadata(locale, async (locale) => {
    const t = catalogueMessages[locale].deck
    const page = await load(locale, decode(handle), decode(deck), edition)
    if (page.kind !== 'found') return { title: t.missingTitle, indexable: false }
    const description = page.edition.description ? markdownText(page.edition.description) : ''
    return {
      title: page.edition.name || page.deckId,
      ...(description ? { description: description.slice(0, 160) } : {}),
      paths: {
        fr: deckPagePath('fr', page.handle, page.deckId),
        en: deckPagePath('en', page.handle, page.deckId),
      },
      // A pending deck is shown to its author only, never indexed.
      indexable: page.status === 'approved',
    }
  })
}

/**
 * A deck's public page (drawn by DeckView): its header and tags, « Suivre ce deck dans Anki »,
 * « En bref », what the visitor may do with the tags (suggest one, or as its author accept, reject
 * and remove), the preview carousel, the description and the version history. Pending: its author
 * only (404 for anyone else). Hidden: the not-found boundary of this segment says it was withdrawn.
 */
export default async function DeckPage({ params, searchParams }: Props) {
  const { locale, handle, deck } = await params
  const edition = param((await searchParams)['edition'])
  return publicPage(locale, async (locale) => {
    const page = await load(locale, decode(handle), decode(deck), edition)
    if (page.kind !== 'found') notFound()
    const payload = await sitePayload()
    const customerId = await displayedCustomer(payload)
    // Always carries the edition: the « Avis » paging links append `&avis=N#avis` to it.
    const retour = `${deckPagePath(locale, page.handle, page.deckId)}?edition=${encodeURIComponent(page.edition.code)}`
    const follow: FollowStatus =
      customerId === null
        ? {
            kind: 'signed_out',
            // Comes back following: the edition is followed on arrival (FollowButton).
            signInHref: `${signInPath(locale)}?retour=${encodeURIComponent(
              `${retour}&${FOLLOW_ON_ARRIVAL}=1#deck-follow`,
            )}`,
          }
        : {
            kind: 'signed_in',
            following: await isFollowing(payload, customerId, page.address(page.edition.code)),
            hasDevice: (await listDevices(payload, customerId)).length > 0,
            followOnArrival: param((await searchParams)[FOLLOW_ON_ARRIVAL]) === '1',
            ankiConnected: ankiConnectedAction,
            follow: followEditionAction,
            unfollow: unfollowEditionAction,
          }
    // Only an approved deck has reviews; a null page (hidden meanwhile) leaves the section out.
    const list =
      page.status === 'approved'
        ? await ratingsPage(payload, page.id, customerId, param((await searchParams)['avis']))
        : null
    const ratings = list && {
      page: list,
      signInHref: `${signInPath(locale)}?retour=${encodeURIComponent(`${retour}#avis`)}`,
      pageHref: retour,
      actions: {
        save: saveRatingAction,
        remove: deleteRatingAction,
        answer: answerRatingAction,
        removeAnswer: deleteRatingAnswerAction,
        report: reportRatingAction,
      },
      chooseHandle: chooseHandleAction,
    }
    const shownTags = await deckTags(payload).deckPageTags(customerId, page.handle, page.deckId)
    const tags = shownTags && {
      tags: shownTags,
      actions: {
        propose: proposeTagAction,
        withdraw: withdrawTagAction,
        accept: acceptTagAction,
        reject: rejectTagAction,
        remove: removeTagAction,
      },
    }
    // Only a published deck whose link to its repository works takes suggestions.
    const suggest =
      page.status === 'approved' && (await deckTakesSuggestions(payload, page.id))
        ? { href: suggestFixPath(locale, page.handle, page.deckId, page.edition.code) }
        : undefined
    return (
      <DeckView
        locale={locale}
        page={page}
        now={new Date()}
        follow={follow}
        ratings={ratings ?? undefined}
        tags={tags ?? undefined}
        // Anyone may report a published deck, signed in or not.
        report={page.status === 'approved' ? reportDeckAction : undefined}
        suggest={suggest}
      />
    )
  })
}
