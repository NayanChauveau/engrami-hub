'use client'
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import type { AccountLook } from '@/core/slots/AccountSections'
import type { Locale } from '@/core/i18n/locales'
import { QueryIsland } from '@/core/query/QueryIsland'
import { Button } from '@/site/ui/primitives/button'
import { Notice } from '@/site/ui/primitives/feedback/Notice'
import { accountMessages } from '../messages'
import { leave, lookOf } from '../ui/account-client'
import { lastUsedText, useAccountDevices } from '../ui/use-account-devices'

/**
 * « Sessions ouvertes » under « Connexion » (CPT-103, CPT-104; Site-Compte, Site-Compte-mobile):
 * each live session of the account, its device and when it served last, « Fermer » on the others.
 * Shown once there is a session to list; a closing that fails says so, the buttons below stay.
 */
function DevicesList({
  locale,
  look,
  navigate,
  now,
}: {
  locale: Locale
  look?: AccountLook | undefined
  navigate: (url: string) => void
  now: () => Date
}) {
  const t = accountMessages[locale].account
  const { devices, failed, closing, close } = useAccountDevices(locale, navigate)
  if (devices.length === 0 && !failed) return null
  return (
    <div data-slot="account-devices" className="flex flex-col gap-3">
      <h3 id="account-devices-title" data-slot="account-devices-title">
        {t.devicesTitle}
      </h3>
      {devices.length > 0 && (
        <ul aria-labelledby="account-devices-title" className="flex flex-col gap-3">
          {devices.map((device) => (
            <li
              key={device.id}
              data-slot="account-device"
              data-current={device.current ? 'true' : undefined}
              className="flex items-center justify-between gap-3"
            >
              <span className="flex flex-col">
                <span data-slot="account-device-name">{device.device ?? t.unknownDevice}</span>
                <span
                  data-slot="account-device-when"
                  className={look?.hintClassName ?? 'text-muted-foreground'}
                >
                  {device.current ? t.thisDevice : lastUsedText(device.lastUsedAt, now(), locale)}
                </span>
              </span>
              {device.current ? null : (
                <Button
                  type="button"
                  {...lookOf(look, look?.closeSession, 'outline')}
                  data-action="close-session"
                  disabled={closing !== null}
                  aria-busy={closing === device.id ? true : undefined}
                  onClick={() => {
                    close(device.id)
                  }}
                >
                  {t.closeSession}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {failed && (
        <Notice tone="error" attributes={look?.notices?.error}>
          {t.devicesError}
        </Notice>
      )}
    </div>
  )
}

export function AccountDevices({
  locale,
  look,
  navigate = leave,
  now = () => new Date(),
  client,
}: {
  locale: Locale
  look?: AccountLook | undefined
  navigate?: (url: string) => void
  /** The time « Il y a 3 jours » counts from (a test sets it). */
  now?: () => Date
  /** A cache of its own (a test's); none: the page's, shared by its islands. */
  client?: QueryClient
}) {
  const list = <DevicesList locale={locale} look={look} navigate={navigate} now={now} />
  return client ? (
    <QueryClientProvider client={client}>{list}</QueryClientProvider>
  ) : (
    <QueryIsland>{list}</QueryIsland>
  )
}
