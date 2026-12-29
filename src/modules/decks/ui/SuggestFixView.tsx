import Link from 'next/link'
import type { Locale } from '@/core/i18n/locales'
import { Notice } from '@ds/primitives/feedback/Notice'
import { catalogueMessages } from '../catalogue-messages'
import { suggestFixPath } from '../paths'
import type { SearchNotesResult, SendSuggestionResult } from './results'
import { Section } from './components/Section'
import { NotePreview } from './NotePreview'
import { NoteSearch } from './NoteSearch'
import { SuggestFixForm, type EditableField } from './SuggestFixForm'
import type { SuggestionFormInput } from './suggest-fix-forms'

const focus =
  'outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'

/** What the suggestion page shows: nothing to suggest on, the search, or one note's form. */
export type SuggestFixState =
  | { kind: 'unavailable' }
  | { kind: 'search'; unknownNote: boolean }
  | {
      kind: 'note'
      guid: string
      notetype: string
      fields: readonly EditableField[]
      /** The preview route of each side of the note. */
      preview: { front: string; back: string }
    }

/**
 * « Suggérer une correction » for one edition of a deck: its breadcrumb back to the deck, then the
 * search over the edition's notes, or the note picked (its preview and the form), or the short
 * « Ce deck ne reçoit pas de corrections ». The server actions come from the page.
 */
export function SuggestFixView({
  locale,
  handle,
  deckId,
  deckName,
  edition,
  deckHref,
  state,
  search,
  send,
}: {
  locale: Locale
  handle: string
  deckId: string
  deckName: string
  edition: string
  /** The deck's public page (the edition shown). */
  deckHref: string
  state: SuggestFixState
  search: (
    deck: { handle: string; deckId: string },
    edition: string,
    query: string,
  ) => Promise<SearchNotesResult>
  send: (
    deck: { handle: string; deckId: string },
    input: SuggestionFormInput,
    locale: string,
  ) => Promise<SendSuggestionResult>
}) {
  const t = catalogueMessages[locale].suggestFix
  const searchHref = suggestFixPath(locale, handle, deckId, edition)
  return (
    <div className="mx-auto flex w-full max-w-page flex-col gap-6 px-6 py-8 sm:py-12">
      <nav aria-label={catalogueMessages[locale].deck.breadcrumb}>
        <Link
          href={deckHref}
          className={`inline-flex min-h-11 items-center rounded-lg text-sm text-muted-foreground hover:text-brand ${focus}`}
        >
          <span aria-hidden="true">‹&nbsp;</span>
          {t.backToDeck(deckName)}
        </Link>
      </nav>
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-bold tracking-tight wrap-anywhere sm:text-3xl">
          {state.kind === 'unavailable' ? t.unavailableTitle : t.title}
        </h1>
        <p className="text-muted-foreground">
          {state.kind === 'unavailable' ? t.unavailableText : t.intro}
        </p>
      </header>

      {state.kind === 'search' && (
        <>
          {state.unknownNote && <Notice>{t.unknownNote}</Notice>}
          <Section id="suggest-search" title={t.findTitle}>
            <NoteSearch
              locale={locale}
              handle={handle}
              deckId={deckId}
              edition={edition}
              search={search}
            />
          </Section>
        </>
      )}

      {state.kind === 'note' && (
        <>
          <Section id="suggest-note" title={`${t.note} · ${state.notetype}`}>
            <div className="flex flex-col gap-3">
              <NotePreview locale={locale} src={state.preview} />
              <p>
                <Link
                  href={searchHref}
                  className={`inline-flex min-h-11 items-center rounded-lg text-sm text-brand underline-offset-2 hover:underline ${focus}`}
                >
                  {t.changeNote}
                </Link>
              </p>
            </div>
          </Section>
          <Section id="suggest-form" title={t.title}>
            <SuggestFixForm
              key={state.guid}
              locale={locale}
              handle={handle}
              deckId={deckId}
              edition={edition}
              guid={state.guid}
              fields={state.fields}
              send={send}
              searchHref={searchHref}
            />
          </Section>
        </>
      )}
    </div>
  )
}
