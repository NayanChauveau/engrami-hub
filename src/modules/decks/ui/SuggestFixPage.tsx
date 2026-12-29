import { notFound, redirect } from 'next/navigation'
import { cache } from 'react'
import { catalogueMessages } from '../catalogue-messages'
import { deckPagePath } from '../paths'
import { deckPage, githubLinkingEnabled, suggestionAccess, suggestionNote } from '../server'
import { searchNotesAction, sendSuggestionAction } from './actions'
import { param, publicMetadata, publicPage } from './public-shell'
import { displayedCustomer, sitePayload } from './session'
import { suggestFixRoute } from './suggest-fix-route'
import { SuggestFixView, type SuggestFixState } from './SuggestFixView'
import type { EditableField } from './SuggestFixForm'
import { previewNotePath } from '../domain/serving'

interface Props {
  params: Promise<{ locale: string; handle: string; deck: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

const decode = (segment: string) => {
  try {
    return decodeURIComponent(segment)
  } catch {
    return ''
  }
}

/** One request's deck (public reads only: a pending deck takes no suggestions), shared by metadata and page. */
const load = cache(
  async (locale: string, handle: string, deckId: string, edition: string | undefined) => {
    const payload = await sitePayload()
    return deckPage(payload, {
      handle,
      deckId,
      edition,
      locale,
      viewer: () => Promise.resolve(null),
    })
  },
)

export async function generateMetadata({ params, searchParams }: Props) {
  const { locale, handle, deck } = await params
  const edition = param((await searchParams)['edition'])
  return publicMetadata(locale, async (locale) => {
    const t = catalogueMessages[locale]
    const page = await load(locale, decode(handle), decode(deck), edition)
    if (page.kind !== 'found') return { title: t.deck.missingTitle, indexable: false }
    return { title: t.suggestFix.pageTitle(page.edition.name || page.deckId), indexable: false }
  })
}

/**
 * `/{locale}/d/<handle>/<deck-id>/corriger?edition=<code>[&note=<guid>]`: a signed-in learner finds
 * a note of the edition (a missing or unknown edition is the deck's default one), picks a field and
 * sends the fix. A signed-out visitor goes to the sign-in and comes back to this very address. A
 * deck that is not published is the deck's 404; a deck without a working link to a repository (or
 * with the feature off) gets a short « Ce deck ne reçoit pas de corrections ». An unknown `note`
 * falls back to the search, with a notice.
 */
export default async function SuggestFixPage({ params, searchParams }: Props) {
  const { locale, handle: rawHandle, deck: rawDeck } = await params
  const query = await searchParams
  return publicPage(locale, async (locale) => {
    const handle = decode(rawHandle)
    const deckId = decode(rawDeck)
    const page = await load(locale, handle, deckId, param(query['edition']))
    const payload = await sitePayload()
    const found = page.kind === 'found' ? page : null
    const route = await suggestFixRoute({
      locale,
      deck: found && {
        handle: found.handle,
        deckId: found.deckId,
        edition: found.edition.code,
        published: found.status === 'approved',
      },
      note: param(query['note']),
      signedIn: async () => (await displayedCustomer(payload)) !== null,
      featureOn: githubLinkingEnabled(),
      access: async () =>
        (
          await suggestionAccess(payload, {
            handle: found?.handle ?? '',
            deckId: found?.deckId ?? '',
            edition: found?.edition.code ?? '',
          })
        ).kind,
    })
    if (route.kind === 'not_found' || !found) notFound()
    if (route.kind === 'redirect') redirect(route.to)
    const edition = found.edition.code
    const deckName = found.edition.name || found.deckId
    const base = { locale, handle: found.handle, deckId: found.deckId, deckName, edition }
    const deckHref = `${deckPagePath(locale, found.handle, found.deckId)}?edition=${encodeURIComponent(edition)}`
    const view = (state: SuggestFixState) => (
      <SuggestFixView
        {...base}
        deckHref={deckHref}
        state={state}
        search={searchNotesAction}
        send={sendSuggestionAction}
      />
    )
    if (route.kind === 'unavailable') return view({ kind: 'unavailable' })
    if (route.note === undefined) return view({ kind: 'search', unknownNote: false })
    const note = await suggestionNote(payload, {
      handle: found.handle,
      deckId: found.deckId,
      edition,
      guid: route.note,
    })
    if (!note) return view({ kind: 'search', unknownNote: true })
    const fields: EditableField[] = note.fields.map((field) => ({
      name: field.name,
      kind: field.text.kind,
      ...(field.text.kind === 'rich' ? {} : { text: field.text.text }),
    }))
    const preview = (side: 'front' | 'back') =>
      previewNotePath(found.handle, found.deckId, edition, note.guid, side, locale)
    return view({
      kind: 'note',
      guid: note.guid,
      notetype: note.notetype,
      fields,
      preview: { front: preview('front'), back: preview('back') },
    })
  })
}
