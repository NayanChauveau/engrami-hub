import { isLocale } from '@/core/i18n/locales'
import type { AccountsExtension } from '@/modules/accounts/extension'
import { retireAccountDecks } from '../../application/review'
import { decksDeps, devices, follows } from '../../composition'
import { deckMessages } from '../../messages'
import { authorSpacePath, devicesPath, followsPath } from '../../paths'

/**
 * What decks adds to visitor accounts:
 * - deleting an account hides all its decks ("Compte supprimé") and revokes their tokens, in one
 *   statement of the deletion's transaction. The `authors` entry stays (its `customer` becomes
 *   null), so the handle is never given to someone else and the decks can't be approved again;
 * - deleting an account also revokes its Anki devices and deletes its follows;
 * - the account page links to the author space ("Mes decks"), the followed decks ("Mes decks
 *   suivis") and the connected devices ("Appareils connectés");
 * - the header names the visitor's menu after their handle, once chosen.
 */
export const accountsExtension: AccountsExtension = {
  async beforeCustomerDelete({ req, customerId }) {
    await devices(req.payload, req).revokeAllDevices(customerId)
    await follows(req.payload, req).removeAll(customerId)
    await retireAccountDecks(decksDeps(req.payload, req), customerId)
  },
  accountLinks: (locale) =>
    isLocale(locale)
      ? [
          { href: authorSpacePath(locale), label: deckMessages[locale].space.title },
          { href: followsPath(locale), label: deckMessages[locale].follows.listTitle },
          { href: devicesPath(locale), label: deckMessages[locale].devices.listTitle },
        ]
      : [],
  async visitorName({ payload, customerId }) {
    return (await decksDeps(payload).store.authorOfCustomer(customerId))?.handle ?? null
  },
}
