import { redirect } from 'next/navigation'
import { signInPath } from '@/modules/accounts/paths'
import { deckMessages } from '../messages'
import { devicesPath } from '../paths'
import { listDevices } from '../server'
import { revokeDeviceAction } from './actions'
import { AuthorShell } from './AuthorShell'
import { DevicesView } from './DevicesView'
import { accountPage, authorMetadata } from './page-shell'
import { displayedCustomer, sitePayload } from './session'

export const generateMetadata = authorMetadata((locale) => deckMessages[locale].devices.listTitle)
export default async function DevicesPage(props: { params: Promise<{ locale: string }> }) {
  return accountPage(props, async (locale) => {
    const payload = await sitePayload()
    const customerId = await displayedCustomer(payload)
    if (customerId === null)
      redirect(`${signInPath(locale)}?retour=${encodeURIComponent(devicesPath(locale))}`)
    return (
      <AuthorShell locale={locale} current="devices">
        <DevicesView
          locale={locale}
          devices={await listDevices(payload, customerId)}
          now={new Date()}
          revoke={revokeDeviceAction}
        />
      </AuthorShell>
    )
  })
}
