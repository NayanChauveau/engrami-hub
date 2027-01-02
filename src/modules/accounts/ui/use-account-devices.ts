'use client'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Locale } from '@/core/i18n/locales'
import { signInPath } from '../paths'
import { leave } from './account-client'

/**
 * « Sessions ouvertes » on « Mon compte » (CPT-103, CPT-104), without any look: the live sessions
 * of the account, read through TanStack Query, and closing one. Never optimistic (CPT-104): a
 * session leaves the list once the site has closed it. Closing this one leads to the sign-in.
 */

/** A session as the list shows it: no token, no address. */
export interface AccountDevice {
  id: string
  client: 'app' | 'web' | null
  device: string | null
  lastUsedAt: Date
  current: boolean
}

/** The cache key of the list, for a site's page that reads it on the server too. */
export const ACCOUNT_DEVICES_KEY = ['accounts', 'devices'] as const

const date = (value: unknown) => {
  const at = typeof value === 'string' || value instanceof Date ? new Date(value) : null
  return at && !Number.isNaN(at.getTime()) ? at : null
}

/** The sessions the site answered (`/api/auth/account/devices`); an odd row is left out. */
export function devicesFrom(body: unknown): AccountDevice[] {
  if (typeof body !== 'object' || body === null) return []
  const sessions: unknown = Reflect.get(body, 'sessions')
  if (!Array.isArray(sessions)) return []
  return sessions.flatMap((row: unknown) => {
    if (typeof row !== 'object' || row === null) return []
    const id: unknown = Reflect.get(row, 'id')
    const client: unknown = Reflect.get(row, 'client')
    const device: unknown = Reflect.get(row, 'device')
    const lastUsedAt = date(Reflect.get(row, 'lastUsedAt'))
    if (typeof id !== 'string' || id === '' || !lastUsedAt) return []
    return [
      {
        id,
        client: client === 'app' || client === 'web' ? client : null,
        device: typeof device === 'string' && device !== '' ? device : null,
        lastUsedAt,
        current: Reflect.get(row, 'current') === true,
      },
    ]
  })
}

/** When a session served last (Site-Compte, App-Appareils): the kit's one version, site and app. */
export { lastUsedText } from '@packages/i18n/src/relative-time.ts'

async function readDevices(): Promise<AccountDevice[]> {
  const response = await fetch('/api/auth/account/devices')
  if (!response.ok) throw new Error(`HTTP ${String(response.status)}`)
  return devicesFrom(await response.json())
}

async function closeDevice(id: string): Promise<{ current: boolean }> {
  const response = await fetch('/api/auth/account/devices/close', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id }),
  })
  // Already gone (closed elsewhere): the list is read again, as for a closing.
  if (response.status === 404) return { current: false }
  if (!response.ok) throw new Error(`HTTP ${String(response.status)}`)
  const body: unknown = await response.json()
  return {
    current: typeof body === 'object' && body !== null && Reflect.get(body, 'current') === true,
  }
}

export interface AccountDevicesState {
  devices: readonly AccountDevice[]
  pending: boolean
  /** A session could not be closed. A list that cannot be read is not shown: the buttons stay. */
  failed: boolean
  /** The session being closed, if one is. */
  closing: string | null
  close: (id: string) => void
}

export function useAccountDevices(
  locale: Locale,
  navigate: (url: string) => void = leave,
): AccountDevicesState {
  const client = useQueryClient()
  const list = useQuery({ queryKey: ACCOUNT_DEVICES_KEY, queryFn: readDevices, retry: false })
  const closing = useMutation({
    mutationFn: closeDevice,
    onSuccess: async ({ current }) => {
      if (current) {
        navigate(signInPath(locale))
        return
      }
      await client.invalidateQueries({ queryKey: ACCOUNT_DEVICES_KEY })
    },
  })
  return {
    devices: list.data ?? [],
    pending: list.isPending,
    failed: closing.isError,
    closing: closing.isPending ? closing.variables : null,
    close: (id) => {
      closing.mutate(id)
    },
  }
}
