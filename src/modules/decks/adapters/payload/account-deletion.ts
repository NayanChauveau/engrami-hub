import { isLocale } from '@/core/i18n/locales'
import type { AccountsExtension } from '@/modules/accounts/extension'
import { revokeAccountDeckTokens } from '../../application/review'
import { catalogueIndex, decksDeps, devices, follows, ratings } from '../../composition'
import { forgetCardSuggestionsOf } from './card-suggestions-store'
import { removeGithubLinksOfCustomer } from './github-links-store'
import { removePublishSessionsOfCustomer } from './publish-sessions-store'
import { deckAccountLinks } from '../../ui/account-links'

/** The most decks whose catalogue row is rewritten by an account deletion. */
const FOLLOWED_DECKS_REFRESHED = 100

/**
 * What decks adds to visitor accounts:
 * - deleting an account keeps its decks as they are and revokes their tokens, in one statement of
 *   the deletion's transaction. The `authors` entry stays (its `customer` becomes null), so the
 *   handle is never given to someone else;
 * - deleting an account also revokes its Anki devices and deletes its follows;
 * - deleting an account keeps its ratings and answers, under the handle (their person becomes
 *   null, before the customer row goes: the foreign keys would set it null anyway on NOT NULL
 *   columns), and deletes the account's reports, in one statement;
 * - deleting an account deletes the GitHub links of its decks (corrections are no longer received)
 *   and their publish sessions (no `ens_` token of theirs works any more);
 * - deleting an account erases the account of its card suggestions and deletes its suggestion blocks;
 * - deleting an account also deletes its tag proposals (the foreign key cascades, see `schema` in
 *   module.ts);
 * - the account navigation links to the followed decks, the connected devices and the author
 *   space, in that order (`deckAccountLinks`);
 * - the header names the visitor's menu after their handle, once chosen.
 */
export const accountsExtension: AccountsExtension = {
  async beforeCustomerDelete({ req, customerId }) {
    await devices(req.payload, req).revokeAllDevices(customerId)
    const followed = await follows(req.payload, req).removeAll(customerId)
    // The public follower counts go down with the follows, not an hour later (bounded: the hourly
    // refresh repairs the rest).
    const index = catalogueIndex(req.payload, req)
    for (const deck of followed.slice(0, FOLLOWED_DECKS_REFRESHED)) await index.upsertDeck(deck)
    await ratings(req.payload, req).forgetPerson(customerId)
    // Their decks stay, but nobody could remove a link to a repository of a deleted account.
    await removeGithubLinksOfCustomer(req.payload, customerId, req)
    await removePublishSessionsOfCustomer(req.payload, customerId, req)
    // Its suggestions lose the account (the issues stay), and its block rows go.
    await forgetCardSuggestionsOf(req.payload, customerId, req)
    await revokeAccountDeckTokens(decksDeps(req.payload, req), customerId)
  },
  accountLinks: (locale) => (isLocale(locale) ? deckAccountLinks(locale) : []),
  async visitorName({ payload, customerId }) {
    return (await decksDeps(payload).store.authorOfCustomer(customerId))?.handle ?? null
  },
}
