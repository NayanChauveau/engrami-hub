'use client'

import { useState } from 'react'
import type { ReviewSource } from '../application/review'
import { EditionSource } from './EditionSource'
import { ReviewActions } from './ReviewActions'

export interface ReviewRow {
  id: number
  /** `handle/deck-id`. */
  name: string
  /** Icon and name of the deck, from its first edition. */
  title: string
  createdAt: string
  index: string
  /** The deck's public page (card preview), visible to administrators while pending. */
  page: string
  description: string | null
  /** The author's homepage (`deck.json`, unverified), https only. */
  homepage: string | null
  editions: readonly {
    code: string
    notes: number
    version: string
    /** The latest version's verified source, `null` when it is not verified. */
    source: ReviewSource | null
  }[]
}

const excerpt = (text: string) => (text.length > 280 ? `${text.slice(0, 277)}…` : text)

/**
 * The pending decks with their actions, and the panel's live region: it outlives the row of a
 * reviewed deck, which leaves the list when the dashboard refreshes.
 */
export function ReviewList({ decks }: { decks: readonly ReviewRow[] }) {
  const [message, setMessage] = useState('')
  return (
    <>
      <p role="status" aria-live="polite">
        {message}
      </p>
      {decks.length === 0 ? (
        <p>Aucun deck en attente.</p>
      ) : (
        <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {decks.map((deck) => (
            <li
              key={deck.id}
              aria-label={deck.name}
              style={{
                padding: 'calc(var(--base) / 2) 0',
                borderTop: '1px solid var(--theme-elevation-100)',
              }}
            >
              <p style={{ margin: '0 0 calc(var(--base) / 4)' }}>
                <strong>{deck.title || deck.name}</strong> ({deck.name}) — créé le {deck.createdAt}
              </p>
              <ul style={{ margin: '0 0 calc(var(--base) / 4)', paddingLeft: 'var(--base)' }}>
                {deck.editions.map((edition) => (
                  <li key={edition.code}>
                    Édition {edition.code} : {edition.notes.toLocaleString('fr-FR')} notes, version{' '}
                    {edition.version} — <EditionSource source={edition.source} />
                  </li>
                ))}
              </ul>
              {deck.description ? (
                <p style={{ margin: '0 0 calc(var(--base) / 4)' }}>{excerpt(deck.description)}</p>
              ) : null}
              <p style={{ margin: '0 0 calc(var(--base) / 4)' }}>
                <a href={deck.page} target="_blank" rel="noopener">
                  Voir la page du deck et l’aperçu des cartes
                </a>
                {deck.homepage ? (
                  <>
                    {' — '}
                    <a href={deck.homepage} target="_blank" rel="noopener noreferrer">
                      site du deck (non vérifié)
                    </a>
                  </>
                ) : null}
                {' — '}
                <a href={`/admin/collections/decks/${String(deck.id)}`}>fiche</a> —{' '}
                <a href={deck.index}>index.json</a>
              </p>
              <ReviewActions id={deck.id} name={deck.name} onDone={setMessage} />
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
