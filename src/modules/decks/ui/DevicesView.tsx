'use client'
import { useState, useTransition } from 'react'
import type { Locale } from '@/core/i18n/locales'
import { Button } from '@ds/primitives/button'
import { Notice } from '@ds/primitives/feedback/Notice'
import { deckMessages } from '../messages'
import { formatDate, relativeTime } from './format'
import { failureOf, type Failed, type Failure } from './results'

interface Device {
  id: number
  name: string
  createdAt: Date
  lastUsedAt: Date | null
}
export function DevicesView({
  locale,
  devices,
  now,
  revoke,
}: {
  locale: Locale
  devices: Device[]
  now: Date
  revoke: (id: number) => Promise<{ ok: true } | Failed>
}) {
  const t = deckMessages[locale].devices
  const [removed, setRemoved] = useState<number[]>([])
  const [failure, setFailure] = useState<Failure | null>(null)
  const [busy, startTransition] = useTransition()
  const visible = devices.filter((device) => !removed.includes(device.id))
  const disconnect = (id: number) => {
    startTransition(async () => {
      setFailure(null)
      try {
        const result = await revoke(id)
        if (result.ok) setRemoved((previous) => [...previous, id])
        else setFailure(failureOf(result.error))
      } catch {
        setFailure('error')
      }
    })
  }
  return (
    <>
      <h1 className="text-2xl font-bold">{t.listTitle}</h1>
      {failure && (
        <Notice tone="error">
          {deckMessages[locale].common[failure === 'signed_out' ? 'signedOut' : failure]}
        </Notice>
      )}
      {visible.length === 0 ? (
        <Notice>{t.empty}</Notice>
      ) : (
        <ul className="flex min-w-0 flex-col gap-4">
          {visible.map((device) => (
            <li
              key={device.id}
              className="flex min-w-0 flex-wrap items-center justify-between gap-4 rounded-[var(--radius)] bg-card p-5 text-card-foreground shadow-[var(--shadow-card)]"
            >
              <div className="min-w-0">
                <h2 className="break-words font-semibold">{device.name}</h2>
                <p className="text-sm text-muted-foreground">
                  {t.connectedAt}{' '}
                  <time dateTime={device.createdAt.toISOString()}>
                    {formatDate(locale, device.createdAt)}
                  </time>
                </p>
                <p className="text-sm text-muted-foreground">
                  {t.lastUsed} :{' '}
                  {device.lastUsedAt ? (
                    <time dateTime={device.lastUsedAt.toISOString()}>
                      {relativeTime(locale, device.lastUsedAt, now) ?? t.justNow}
                    </time>
                  ) : (
                    t.never
                  )}
                </p>
              </div>
              <Button
                size="lg"
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  disconnect(device.id)
                }}
              >
                {t.disconnect}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
