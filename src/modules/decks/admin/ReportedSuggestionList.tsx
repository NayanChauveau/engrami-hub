'use client'

import { Button, useConfig } from '@payloadcms/ui'
import { useRouter } from 'next/navigation'
import { useId, useState } from 'react'
import { MAX_BLOCK_REASON } from '../application/card-suggestions'

export interface ReportedSuggestionRow {
  id: number
  /** `handle/deck-id`, null when the deck has no author any more. */
  deck: string | null
  page: string | null
  deckName: string
  field: string
  /** Only a GitHub address (the server drops any other). */
  issueUrl: string | null
  createdAt: string
  reportedAt: string
  /** How many suggestions the account sent; null once its link is erased (90 days). */
  count: number | null
  /** The reporter's note, empty when none. */
  note: string
  /** False once the account is erased: there is nothing left to block. */
  canBlock: boolean
}

function ReportActions({
  report,
  onDone,
}: {
  report: ReportedSuggestionRow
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
  const label = report.deck ?? `suggestion ${String(report.id)}`
  const [blocking, setBlocking] = useState(false)
  const [reason, setReason] = useState('')
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')

  async function act(action: 'block' | 'dismiss') {
    setPending(true)
    setMessage('')
    try {
      const response = await fetch(
        `${serverURL}${api}/card-suggestions/${String(report.id)}/${action}`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(action === 'block' ? { reason } : {}),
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
      onDone(action === 'block' ? 'Compte bloqué, signalements traités.' : 'Signalement ignoré.')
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
        {report.canBlock && !blocking && (
          <Button
            type="button"
            buttonStyle="primary"
            margin={false}
            disabled={pending}
            aria-label={`Bloquer le compte de la suggestion ${label}`}
            onClick={() => {
              setBlocking(true)
            }}
          >
            Bloquer
          </Button>
        )}
        <Button
          type="button"
          buttonStyle="secondary"
          margin={false}
          disabled={pending}
          aria-label={`Ignorer le signalement de la suggestion ${label}`}
          onClick={() => void act('dismiss')}
        >
          Ignorer
        </Button>
      </div>
      {blocking && (
        <div className="field-type" style={{ marginTop: 'calc(var(--base) / 2)' }}>
          <label htmlFor={reasonId} className="field-label">
            Raison du blocage
          </label>
          <p id={required}>
            Obligatoire. Le compte ne pourra plus suggérer de corrections ; ses autres signalements
            sont traités avec celui-ci.
          </p>
          <textarea
            id={reasonId}
            required
            aria-required="true"
            aria-describedby={required}
            value={reason}
            rows={2}
            maxLength={MAX_BLOCK_REASON}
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
              onClick={() => void act('block')}
            >
              Confirmer le blocage
            </Button>
            <Button
              type="button"
              buttonStyle="secondary"
              margin={false}
              disabled={pending}
              onClick={() => {
                setBlocking(false)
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
 * The open reports on suggestions with their actions, and the panel's live region: it outlives the
 * row of a settled report, which leaves the list when the dashboard refreshes.
 */
export function ReportedSuggestionList({ reports }: { reports: readonly ReportedSuggestionRow[] }) {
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
        <p>Aucune suggestion signalée.</p>
      ) : (
        <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {reports.map((report) => (
            <li
              key={report.id}
              aria-label={`Signalement de la suggestion ${report.deck ?? String(report.id)}`}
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
                  `Suggestion ${String(report.id)}`
                )}
                {' — '}
                {report.deckName} — champ <strong>{report.field}</strong>
              </p>
              <dl style={{ margin: '0 0 calc(var(--base) / 4)' }}>
                <dt>Envoyée le</dt>
                <dd>{report.createdAt}</dd>
                <dt>Signalée le</dt>
                <dd>{report.reportedAt}</dd>
                <dt>Compte</dt>
                <dd>
                  {report.count === null
                    ? 'effacé'
                    : `${String(report.count)} ${report.count === 1 ? 'suggestion' : 'suggestions'}`}
                </dd>
                {report.note ? (
                  <>
                    <dt>Note du signalement</dt>
                    <dd style={{ whiteSpace: 'pre-line' }}>{report.note}</dd>
                  </>
                ) : null}
              </dl>
              <p style={{ margin: '0 0 calc(var(--base) / 4)' }}>
                {report.issueUrl && (
                  <>
                    <a href={report.issueUrl} target="_blank" rel="noopener noreferrer">
                      issue GitHub
                    </a>
                    {' · '}
                  </>
                )}
                <a href={`${admin}/collections/card-suggestions/${String(report.id)}`}>
                  fiche de la suggestion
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
