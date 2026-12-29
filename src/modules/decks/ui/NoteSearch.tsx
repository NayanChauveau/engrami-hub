'use client'
import Link from 'next/link'
import { useEffect, useId, useState } from 'react'
import type { Locale } from '@/core/i18n/locales'
import { Field, FieldDescription, FieldLabel } from '@ds/primitives/field'
import { Input } from '@ds/primitives/input'
import { Notice } from '@ds/primitives/feedback/Notice'
import type { NoteHit } from '../application/note-search'
import { catalogueMessages } from '../catalogue-messages'
import { suggestFixPath } from '../paths'
import type { SearchNotesResult } from './results'

/** The pause after the last keystroke before the search runs. */
export const SEARCH_DEBOUNCE_MS = 300

const focus =
  'outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'

/**
 * « Chercher la note »: a search field over the notes of the edition (a server action, started
 * 300 ms after the last keystroke; an older answer never replaces a newer one). Each result is a
 * link to the suggestion page of that note, labelled as its first card reads: the question, and in
 * small the answer, which tells apart the notes that ask the same thing. Never the note's guid. An
 * empty query shows nothing.
 */
export function NoteSearch({
  locale,
  handle,
  deckId,
  edition,
  search,
}: {
  locale: Locale
  handle: string
  deckId: string
  edition: string
  search: (
    deck: { handle: string; deckId: string },
    edition: string,
    query: string,
  ) => Promise<SearchNotesResult>
}) {
  const t = catalogueMessages[locale].suggestFix
  const id = useId()
  const [query, setQuery] = useState('')
  // The latest answer, with the query it answers (`hits: null`: the search failed).
  const [answer, setAnswer] = useState<{ query: string; hits: NoteHit[] | null } | null>(null)
  const text = query.trim()
  useEffect(() => {
    if (text === '') return
    // The cleanup drops an answer to a query that is no longer the one typed.
    let current = true
    const timer = setTimeout(() => {
      search({ handle, deckId }, edition, text).then(
        (result) => {
          if (current) setAnswer({ query: text, hits: result.ok ? result.hits : null })
        },
        () => {
          if (current) setAnswer({ query: text, hits: null })
        },
      )
    }, SEARCH_DEBOUNCE_MS)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [text, search, handle, deckId, edition])
  const answered = text !== '' && answer?.query === text ? answer : null
  const busy = text !== '' && answered === null
  const failed = answered !== null && answered.hits === null
  const hits = answered?.hits ?? []

  return (
    <div className="flex flex-col gap-4">
      <Field>
        <FieldLabel htmlFor={`${id}-query`}>{t.search}</FieldLabel>
        <FieldDescription id={`${id}-hint`}>{t.searchHint}</FieldDescription>
        <Input
          id={`${id}-query`}
          type="search"
          autoComplete="off"
          aria-describedby={`${id}-hint`}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
          }}
        />
      </Field>
      <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
        {busy
          ? t.searching
          : answered !== null && !failed
            ? hits.length === 0
              ? t.noResults
              : t.results(hits.length)
            : ''}
      </p>
      {failed && <Notice tone="error">{t.searchFailed}</Notice>}
      {hits.length > 0 && (
        <ul aria-label={t.resultsList} className="flex flex-col gap-2">
          {hits.map((hit) => (
            <li key={hit.guid}>
              <Link
                href={suggestFixPath(locale, handle, deckId, edition, hit.guid)}
                className={`flex min-h-11 flex-col justify-center gap-0.5 rounded-lg border border-border px-3 py-2 text-sm hover:bg-accent ${focus}`}
              >
                <span className="wrap-anywhere">
                  {hit.question.trim() === '' ? t.emptyLabel : hit.question}
                </span>
                {hit.answer.trim() !== '' && (
                  <span className="text-xs wrap-anywhere text-muted-foreground">{hit.answer}</span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
