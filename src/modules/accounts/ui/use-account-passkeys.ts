'use client'
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { lastUsedText } from '@packages/i18n/src/relative-time.ts'
import { addPasskey, platformPasskeyAvailable } from './passkey-browser'

/**
 * « Passkeys » on « Mon compte » (CPT-101, CPT-103, CPT-104), without any look: the account's
 * passkeys read through TanStack Query, removing one after a confirmation, adding one with the
 * system's sheet, a code by email first when the sign-in is not recent. Never optimistic: a
 * passkey leaves or joins the list once the site has answered (CPT-104).
 */

/** A passkey as the list shows it (no key, no credential id). */
export interface AccountPasskeyRow {
  id: string
  name: string
  createdAt: Date | null
  lastUsedAt: Date | null
}

/** The cache key of the list, for a site's page that reads it on the server too. */
export const ACCOUNT_PASSKEYS_KEY = ['accounts', 'passkeys'] as const

const date = (value: unknown) => {
  const at = typeof value === 'string' || value instanceof Date ? new Date(value) : null
  return at && !Number.isNaN(at.getTime()) ? at : null
}

/** The passkeys the site answered (`/api/auth/account/passkeys`); an odd row is left out. */
export function passkeysFrom(body: unknown): AccountPasskeyRow[] {
  if (typeof body !== 'object' || body === null) return []
  const rows: unknown = Reflect.get(body, 'passkeys')
  if (!Array.isArray(rows)) return []
  return rows.flatMap((row: unknown) => {
    if (typeof row !== 'object' || row === null) return []
    const id: unknown = Reflect.get(row, 'id')
    const name: unknown = Reflect.get(row, 'name')
    if (typeof id !== 'string' || id === '') return []
    return [
      {
        id,
        name: typeof name === 'string' && name.trim() ? name : 'Passkey',
        createdAt: date(Reflect.get(row, 'createdAt')),
        lastUsedAt: date(Reflect.get(row, 'lastUsedAt')),
      },
    ]
  })
}

async function readPasskeys(): Promise<AccountPasskeyRow[]> {
  const response = await fetch('/api/auth/account/passkeys')
  if (!response.ok) throw new Error(`HTTP ${String(response.status)}`)
  return passkeysFrom(await response.json())
}

const post = (path: string, body: unknown = {}) =>
  fetch(`/api/auth/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

async function removePasskey(id: string): Promise<void> {
  const response = await post('passkey/delete-passkey', { id })
  // Already gone (removed elsewhere): the list is read again, as for a removal.
  if (!response.ok && response.status !== 404) throw new Error(`HTTP ${String(response.status)}`)
}

/**
 * Where adding a passkey stands: `code` a code was sent and is awaited, `wrongCode` and
 * `expiredCode` it was refused, `busy` the sheet or the site is at work, `added` done,
 * `cancelled` the sheet was closed, `failed` the site or the device refused.
 */
export type PasskeyAdding =
  'idle' | 'code' | 'wrongCode' | 'expiredCode' | 'busy' | 'added' | 'cancelled' | 'failed'

const codeErrorOf = async (response: Response): Promise<PasskeyAdding> => {
  const body = (await response.json().catch(() => null)) as unknown
  const code: unknown = typeof body === 'object' && body !== null ? Reflect.get(body, 'code') : null
  return code === 'CODE_EXPIRED' ? 'expiredCode' : 'wrongCode'
}

export interface AccountPasskeysState {
  passkeys: readonly AccountPasskeyRow[]
  /** Whether the device can make a passkey: « Ajouter une passkey » shows only then (CPT-103). */
  canAdd: boolean
  /** A passkey could not be removed, or the list could not be read. */
  failed: boolean
  /** The passkey whose removal is asked (its confirmation shows), or being removed. */
  confirming: string | null
  removing: string | null
  ask: (id: string) => void
  cancel: () => void
  remove: () => void
  adding: PasskeyAdding
  startAdding: () => void
  submitCode: (code: string) => void
  resendCode: () => void
  stopAdding: () => void
}

export function useAccountPasskeys(): AccountPasskeysState {
  const client = useQueryClient()
  const list = useQuery({ queryKey: ACCOUNT_PASSKEYS_KEY, queryFn: readPasskeys, retry: false })
  const device = useQuery({
    queryKey: ['accounts', 'passkeys', 'device'],
    queryFn: platformPasskeyAvailable,
    staleTime: Infinity,
  })
  const [confirming, setConfirming] = useState<string | null>(null)
  const [adding, setAdding] = useState<PasskeyAdding>('idle')
  const removal = useMutation({
    mutationFn: removePasskey,
    onSuccess: async () => {
      setConfirming(null)
      await client.invalidateQueries({ queryKey: ACCOUNT_PASSKEYS_KEY })
    },
  })
  const sheet = async () => {
    setAdding('busy')
    const outcome = await addPasskey()
    if (outcome === 'code') {
      await sendCode()
      return
    }
    if (outcome === 'ok') await client.invalidateQueries({ queryKey: ACCOUNT_PASSKEYS_KEY })
    setAdding(outcome === 'ok' ? 'added' : outcome === 'cancelled' ? 'cancelled' : 'failed')
  }
  const sendCode = async () => {
    const response = await post('account/passkeys/code')
    if (!response.ok) {
      setAdding('failed')
      return
    }
    const body = (await response.json()) as unknown
    const needed: unknown = typeof body === 'object' && body !== null && Reflect.get(body, 'needed')
    if (needed === true) setAdding('code')
    else await sheet()
  }
  const run = (step: () => Promise<void>) => {
    step().catch(() => {
      setAdding('failed')
    })
  }
  return {
    passkeys: list.data ?? [],
    canAdd: device.data === true,
    failed: list.isError || removal.isError,
    confirming,
    removing: removal.isPending ? removal.variables : null,
    ask: (id) => {
      removal.reset()
      setConfirming(id)
    },
    cancel: () => {
      setConfirming(null)
    },
    remove: () => {
      if (confirming) removal.mutate(confirming)
    },
    adding,
    startAdding: () => {
      run(sendCode)
    },
    submitCode: (code) => {
      run(async () => {
        setAdding('busy')
        const response = await post('account/passkeys/confirm', { code })
        if (!response.ok) {
          setAdding(await codeErrorOf(response))
          return
        }
        await sheet()
      })
    },
    resendCode: () => {
      run(sendCode)
    },
    stopAdding: () => {
      setAdding('idle')
    },
  }
}

/** « Ajoutée le 29 déc. 2026 · utilisée aujourd'hui » (Site-Compte, App-Appareils), site and app. */
export function passkeyWhenText(
  passkey: AccountPasskeyRow,
  now: Date,
  locale: string,
  words: { passkeyAdded: (date: string) => string; passkeyUsed: (when: string) => string },
): string {
  const added = passkey.createdAt
    ? words.passkeyAdded(
        new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(
          passkey.createdAt,
        ),
      )
    : null
  const used = passkey.lastUsedAt ? lastUsedText(passkey.lastUsedAt, now, locale) : null
  const usedLower = used ? used.charAt(0).toLocaleLowerCase(locale) + used.slice(1) : null
  return [added, usedLower ? words.passkeyUsed(usedLower) : null].filter(Boolean).join(' · ')
}
