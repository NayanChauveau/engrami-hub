import { headers } from 'next/headers'
import { requestIdentity } from '@/core/http/request-guards'
import { deckMessages } from '../messages'
import { deviceCodeAttempt, findPendingByUserCode, parseUserCode, formatUserCode } from '../server'
import { deviceCodeSchema, MAX_DEVICE_CODE } from './account-forms'
import { approveDeviceAction, denyDeviceAction } from './actions'
import { AuthorizeDeviceView } from './AuthorizeDeviceView'
import { accountPage, authorMetadata } from './page-shell'
import { displayedCustomer, sitePayload } from './session'

export interface AuthorizePageProps {
  params: Promise<{ locale: string }>
  searchParams: Promise<{ code?: string | string[] }>
}
export const generateMetadata = authorMetadata((locale) => deckMessages[locale].devices.title)
export default async function AuthorizeDevicePage(props: AuthorizePageProps) {
  return accountPage(props, async (locale) => {
    const raw = (await props.searchParams).code
    // The code form's schema (account-forms.ts), applied again: the address comes from anyone.
    const given = deviceCodeSchema.safeParse({ code: raw })
    const parsed = given.success ? parseUserCode(given.data.code) : null
    if (!parsed) {
      // A code in the wrong format is shown back, marked, so it can be corrected.
      const typed = typeof raw === 'string' && raw.length <= MAX_DEVICE_CODE ? raw : ''
      return (
        <AuthorizeDeviceView
          locale={locale}
          state="code"
          code={typed}
          codeRefused={typeof raw === 'string' && raw.trim() !== ''}
        />
      )
    }
    const code = formatUserCode(parsed)
    const payload = await sitePayload()
    const customer = await displayedCustomer(payload)
    if (customer === null) return <AuthorizeDeviceView locale={locale} state="signIn" code={code} />
    const allowed = deviceCodeAttempt(
      requestIdentity(new Request('https://local.invalid', { headers: await headers() })),
    )
    const pending = allowed ? await findPendingByUserCode(payload, code) : null
    return (
      <AuthorizeDeviceView
        locale={locale}
        state={pending ? 'pending' : 'invalid'}
        code={code}
        deviceName={pending?.deviceName}
        approve={approveDeviceAction.bind(null, code)}
        deny={denyDeviceAction.bind(null, code)}
      />
    )
  })
}
