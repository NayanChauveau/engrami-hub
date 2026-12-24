'use client'

import { Button, useConfig } from '@payloadcms/ui'
import { useRouter } from 'next/navigation'
import { useId, useState } from 'react'
import { MAX_RATING_TEXT } from '../application/ratings'

export interface ReportedRatingRow {
  id: number
  /** The reviewer's public handle. */
  handle: string
  /** The reviewer's account is deleted. */
  deleted: boolean
  stars: number
  body: string
  /** `handle/deck-id`, null once the deck is gone. */
  deck: string | null
  page: string | null
  reports: readonly { reason: 'spam' | 'offensive' | 'other'; note: string; date: string }[]
}

const reasons = {
  spam: 'Publicité ou spam',
  offensive: 'Propos injurieux ou illicites',
  other: 'Autre',
} as const

const excerpt = (text: string) => (text.length > 280 ? `${text.slice(0, 277)}…` : text)

function RatingActions({
  rating,
  onDone,
}: {
  rating: ReportedRatingRow
  onDone: (message: string) => void
}) {
  const {
    config: {
      routes: { api },
      serverURL,
    },
  } = useConfig()
  const router = useRouter()
  const reasonId = useId()
  const required = useId()
  const [hiding, setHiding] = useState(false)
  const [reason, setReason] = useState('')
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')

  async function act(action: 'hide' | 'dismiss') {
    setPending(true)
    setMessage('')
    try {
      const response = await fetch(`${serverURL}${api}/ratings/${String(rating.id)}/${action}`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(action === 'hide' ? { reason } : {}),
      })
      const body: unknown = await response.json().catch(() => ({}))
      if (!response.ok) {
        // Every refusal of the endpoints (`code`) comes with its own French `message`; anything
        // else (a lost session, an error page without JSON) gets the generic sentence.
        const text: unknown = Reflect.get(Object(body), 'message')
        setMessage(typeof text === 'string' ? text : 'Action impossible pour le moment.')
        return
      }
      onDone(action === 'hide' ? 'Avis masqué.' : 'Signalements ignorés.')
      router.refresh()
    } catch {
      setMessage('Action impossible pour le moment.')
    } finally {
      setPending(false)
    }
  }

  return (
    <div>
      <div style={{ display: 'flex', gap: 'calc(var(--base) / 2)', flexWrap: 'wrap' }}>
        {!hiding && (
          <Button
            type="button"
            buttonStyle="primary"
            margin={false}
            disabled={pending}
            aria-label={`Masquer l’avis de ${rating.handle}`}
            onClick={() => {
              setHiding(true)
            }}
          >
            Masquer
          </Button>
        )}
        <Button
          type="button"
          buttonStyle="secondary"
          margin={false}
          disabled={pending}
          aria-label={`Ignorer les signalements de l’avis de ${rating.handle}`}
          onClick={() => void act('dismiss')}
        >
          Ignorer
        </Button>
      </div>
      {hiding && (
        <div className="field-type" style={{ marginTop: 'calc(var(--base) / 2)' }}>
          <label htmlFor={reasonId} className="field-label">
            Raison du masquage
          </label>
          <p id={required}>Obligatoire. Visible dans la fiche de l’avis.</p>
          <textarea
            id={reasonId}
            required
            aria-required="true"
            aria-describedby={required}
            value={reason}
            rows={2}
            maxLength={MAX_RATING_TEXT}
            onChange={(event) => {
              setReason(event.target.value)
            }}
          />
          <div style={{ display: 'flex', gap: 'calc(var(--base) / 2)', flexWrap: 'wrap' }}>
            <Button
              type="button"
              buttonStyle="primary"
              margin={false}
              disabled={pending || !reason.trim()}
              onClick={() => void act('hide')}
            >
              Confirmer le masquage
            </Button>
            <Button
              type="button"
              buttonStyle="secondary"
              margin={false}
              disabled={pending}
              onClick={() => {
                setHiding(false)
              }}
            >
              Annuler
            </Button>
          </div>
        </div>
      )}
      {message && <p role="alert">{message}</p>}
    </div>
  )
}

/**
 * The reported ratings with their actions, and the panel's live region: it outlives the row of a
 * handled rating, which leaves the list when the dashboard refreshes.
 */
export function ReportedRatingList({ ratings }: { ratings: readonly ReportedRatingRow[] }) {
  const {
    config: {
      routes: { admin },
    },
  } = useConfig()
  const [message, setMessage] = useState('')
  return (
    <>
      <p role="status" aria-live="polite">
        {message}
      </p>
      {ratings.length === 0 ? (
        <p>Aucun avis signalé.</p>
      ) : (
        <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {ratings.map((rating) => (
            <li
              key={rating.id}
              aria-label={`Avis de ${rating.handle}`}
              style={{
                padding: 'calc(var(--base) / 2) 0',
                borderTop: '1px solid var(--theme-elevation-100)',
              }}
            >
              <p style={{ margin: '0 0 calc(var(--base) / 4)' }}>
                {rating.deck && rating.page ? (
                  <a href={rating.page} target="_blank" rel="noopener">
                    {rating.deck}
                  </a>
                ) : (
                  'Deck supprimé'
                )}
                {' — '}
                <strong>{rating.handle}</strong>
                {rating.deleted ? ' (compte supprimé)' : ''} — {rating.stars}/5
              </p>
              {rating.body ? (
                <p style={{ margin: '0 0 calc(var(--base) / 4)', whiteSpace: 'pre-line' }}>
                  {excerpt(rating.body)}
                </p>
              ) : null}
              <ul style={{ margin: '0 0 calc(var(--base) / 4)', paddingLeft: 'var(--base)' }}>
                {rating.reports.map((report, index) => (
                  <li key={index}>
                    {[reasons[report.reason], report.note, report.date]
                      .filter((part) => part !== '')
                      .join(' — ')}
                  </li>
                ))}
              </ul>
              <p style={{ margin: '0 0 calc(var(--base) / 4)' }}>
                <a href={`${admin}/collections/ratings/${String(rating.id)}`}>fiche</a>
              </p>
              <RatingActions rating={rating} onDone={setMessage} />
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
