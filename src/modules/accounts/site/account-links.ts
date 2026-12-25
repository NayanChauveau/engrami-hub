import { getPayload } from 'payload'
import config from '@payload-config'
import { extensionsOf } from '@/core/modules/resolve'
import { isAccountsExtension, type AccountLink } from '../extension'

/**
 * The pages other modules add to Engrami's account page, in `locale` (`accountLinks` of an
 * `accounts` extension, src/modules/accounts/extension.ts): the decks module's followed decks,
 * devices and author space.
 */
export async function accountLinks(locale: string): Promise<AccountLink[]> {
  const payload = await getPayload({ config })
  return extensionsOf(payload, 'accounts', isAccountsExtension).flatMap((extension) => [
    ...(extension.accountLinks?.(locale) ?? []),
  ])
}
