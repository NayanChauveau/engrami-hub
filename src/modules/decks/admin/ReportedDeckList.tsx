'use client'

import { Button, useConfig } from '@payloadcms/ui'
import { useRouter } from 'next/navigation'
import { useId, useState } from 'react'
import { MAX_HIDE_REASON } from '../application/deck-reports'
import { deckReportReasonLabels } from '../deck-report-labels'
import type { DeckReportReason } from '../domain/deck-report'

export interface ReportedDeckRow {
  id: number
  /** The deck's record id, for its edit form. */
  deckId: number
  /** `handle/deck-id`, null when the deck has no author any more. */
  deck: string | null
  page: string | null
  reason: DeckReportReason
  work: string
  details: string
  /** Null once erased (180 days) or never given. */
  contact: string | null
  date: string
}

const reasons = deckReportReasonLabels

function ReportActions({
  report,
  onDone,
}: {
  report: ReportedDeckRow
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
  const label = report.deck ?? `deck ${String(report.deckId)}`
  const [hiding, setHiding] = useState(false)
  const [reason, setReason] = useState('')
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')

  async function act(action: 'hide' | 'dismiss') {
    setPending(true)
    setMessage('')
    try {
      const response = await fetch(
        `${serverURL}${api}/deck-reports/${String(report.id)}/${action}`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(action === 'hide' ? { reason } : {}),
        },
      )
      const body: unknown = await response.json().catch(() => ({}))
      if (!response.ok) {
        // Every refusal of the endpoints (`code`) comes with its own French `message`; anything
        // else (a lost session, an error page without JSON) gets the generic sentence.
        const text: unknown = Reflect.get(Object(body), 'message')
        setMessage(typeof text === 'string' ? text : 'Action impossible pour le moment.')
        return
      }
      onDone(action === 'hide' ? 'Deck masqué, signalements traités.' : 'Signalement ignoré.')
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
            aria-label={`Masquer le deck ${label}`}
            onClick={() => {
              setHiding(true)
            }}
          >
            Masquer le deck
          </Button>
        )}
        <Button
          type="button"
          buttonStyle="secondary"
          margin={false}
          disabled={pending}
          aria-label={`Ignorer le signalement du deck ${label}`}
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
          <p id={required}>
            Obligatoire. L’auteur la lit dans son espace auteur et peut la contester par e-mail.
          </p>
          <textarea
            id={reasonId}
            required
            aria-required="true"
            aria-describedby={required}
            value={reason}
            rows={2}
            maxLength={MAX_HIDE_REASON}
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
 * The open deck reports with their actions, and the panel's live region: it outlives the row of
 * a settled report, which leaves the list when the dashboard refreshes.
 */
export function ReportedDeckList({ reports }: { reports: readonly ReportedDeckRow[] }) {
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
      {reports.length === 0 ? (
        <p>Aucun deck signalé.</p>
      ) : (
        <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {reports.map((report) => (
            <li
              key={report.id}
              aria-label={`Signalement du deck ${report.deck ?? String(report.deckId)}`}
              style={{
                padding: 'calc(var(--base) / 2) 0',
                borderTop: '1px solid var(--theme-elevation-100)',
              }}
            >
              <p style={{ margin: '0 0 calc(var(--base) / 4)' }}>
                {report.deck && report.page ? (
                  <a href={report.page} target="_blank" rel="noopener">
                    {report.deck}
                  </a>
                ) : (
                  `Deck ${String(report.deckId)}`
                )}
                {' — '}
                <strong>{reasons[report.reason]}</strong> — {report.date}
              </p>
              <dl style={{ margin: '0 0 calc(var(--base) / 4)' }}>
                {report.work ? (
                  <>
                    <dt>Œuvre concernée</dt>
                    <dd style={{ whiteSpace: 'pre-line' }}>{report.work}</dd>
                  </>
                ) : null}
                {report.details ? (
                  <>
                    <dt>Précisions</dt>
                    <dd style={{ whiteSpace: 'pre-line' }}>{report.details}</dd>
                  </>
                ) : null}
                <dt>Contact</dt>
                <dd>
                  {report.contact ? (
                    <a href={`mailto:${report.contact}`}>{report.contact}</a>
                  ) : (
                    'aucun'
                  )}
                </dd>
              </dl>
              <p style={{ margin: '0 0 calc(var(--base) / 4)' }}>
                <a href={`${admin}/collections/decks/${String(report.deckId)}`}>fiche du deck</a>
                {' · '}
                <a href={`${admin}/collections/deck-reports/${String(report.id)}`}>
                  fiche du signalement
                </a>
              </p>
              <ReportActions report={report} onDone={setMessage} />
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
