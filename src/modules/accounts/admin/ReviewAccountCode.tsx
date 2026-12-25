'use client'

import { Button, CopyToClipboard, useConfig, useFormFields } from '@payloadcms/ui'
import { useId, useState } from 'react'
import { REVIEW_ACCOUNT } from '../application/review-account-rules'
import { useHydrated } from '../ui/hydrated'

const t = {
  title: 'Code de connexion',
  help: `Tiré par le serveur, montré une seule fois ici, valable ${String(REVIEW_ACCOUNT.maxDays)} jours au plus. À coller dans le store comme mot de passe, l’adresse ci-dessus comme identifiant.`,
  days: 'Valable (jours)',
  draw: 'Tirer un nouveau code',
  drawing: 'Tirage…',
  revoke: 'Révoquer le code',
  revokeConfirm: 'Oui, révoquer et fermer les sessions du compte',
  cancel: 'Annuler',
  shown: (until: string) =>
    `Code tiré, valable jusqu’au ${until}. Il ne sera plus affiché : le copier maintenant.`,
  revoked:
    'Code révoqué : le compte de démonstration ne se connecte plus, ses sessions sont fermées.',
  failed: 'L’action a échoué.',
  codeLabel: 'Code de démonstration',
  noAddress: 'Saisir l’adresse de démonstration, puis « Sauvegarder ».',
}

/** The message of a Payload error answer (`{ errors: [{ message }] }` or `{ message }`). */
async function errorMessage(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json()
    if (typeof body !== 'object' || body === null) return t.failed
    const errors: unknown = Reflect.get(body, 'errors')
    const first: unknown = Array.isArray(errors) ? errors[0] : body
    const message: unknown =
      typeof first === 'object' && first !== null ? Reflect.get(first, 'message') : undefined
    return typeof message === 'string' && message ? message : t.failed
  } catch {
    return t.failed
  }
}

/**
 * Under the review account's settings: draw a code (shown once, to copy into the store) or revoke
 * it. The page reloads its fields afterwards: the end date shown is the server's.
 */
export function ReviewAccountCode() {
  const {
    config: {
      routes: { api },
      serverURL,
    },
  } = useConfig()
  const savedEmail = useFormFields(([fields]) => fields['email']?.initialValue)
  const title = useId()
  const [days, setDays] = useState<number>(REVIEW_ACCOUNT.defaultDays)
  const hydrated = useHydrated()
  const [pending, setPending] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [message, setMessage] = useState('')
  const [code, setCode] = useState('')

  async function post(path: 'code' | 'revoke', body: unknown) {
    setPending(true)
    setMessage('')
    setCode('')
    try {
      const response = await fetch(`${serverURL}${api}/globals/review-account/${path}`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!response.ok) {
        setMessage(await errorMessage(response))
        return
      }
      const answer: unknown = await response.json()
      if (path === 'revoke') {
        setMessage(t.revoked)
        return
      }
      const drawn = typeof answer === 'object' && answer !== null ? answer : {}
      const value: unknown = Reflect.get(drawn, 'code')
      const until: unknown = Reflect.get(drawn, 'expiresAt')
      setCode(typeof value === 'string' ? value : '')
      setMessage(
        t.shown(
          typeof until === 'string'
            ? new Date(until).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' })
            : '',
        ),
      )
    } catch {
      setMessage(t.failed)
    } finally {
      setPending(false)
      setConfirming(false)
    }
  }

  const hasAddress = typeof savedEmail === 'string' && savedEmail !== ''
  const idle = hydrated && !pending
  return (
    <section className="field-type" aria-labelledby={title}>
      <h3 id={title} className="field-label">
        {t.title}
      </h3>
      <p>{hasAddress ? t.help : t.noAddress}</p>
      {hasAddress ? (
        <div
          style={{
            display: 'flex',
            gap: 'calc(var(--base) / 2)',
            flexWrap: 'wrap',
            alignItems: 'end',
          }}
        >
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {t.days}
            <input
              type="number"
              min={1}
              max={REVIEW_ACCOUNT.maxDays}
              disabled={!hydrated}
              value={days}
              onChange={(event) => {
                setDays(Number(event.target.value))
              }}
              style={{ width: '6rem' }}
            />
          </label>
          <Button
            type="button"
            buttonStyle="primary"
            disabled={!idle}
            margin={false}
            onClick={() => void post('code', { days })}
          >
            {pending ? t.drawing : t.draw}
          </Button>
          {confirming ? (
            <>
              <Button
                type="button"
                buttonStyle="secondary"
                disabled={!idle}
                margin={false}
                onClick={() => void post('revoke', {})}
              >
                {t.revokeConfirm}
              </Button>
              <Button
                type="button"
                buttonStyle="secondary"
                disabled={!idle}
                margin={false}
                onClick={() => {
                  setConfirming(false)
                }}
              >
                {t.cancel}
              </Button>
            </>
          ) : (
            <Button
              type="button"
              buttonStyle="secondary"
              disabled={!idle}
              margin={false}
              onClick={() => {
                setConfirming(true)
              }}
            >
              {t.revoke}
            </Button>
          )}
        </div>
      ) : null}
      <div role="status" aria-live="polite">
        <p>{message}</p>
        {code ? (
          <div
            className="field-type__wrap"
            style={{ display: 'flex', gap: 'calc(var(--base) / 2)', alignItems: 'center' }}
          >
            <input aria-label={t.codeLabel} readOnly value={code} autoComplete="off" />
            <CopyToClipboard value={code} />
          </div>
        ) : null}
      </div>
    </section>
  )
}
