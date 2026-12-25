/**
 * What a site's modules tell « Mon compte » about the signed-in account (extension `accounts`, key
 * `page`): plain facts (`artist: true`…), handed to the `@slot/AccountSections` slot so the site
 * shows only what applies to that account. A site whose modules say nothing hands no facts.
 */
export type AccountFacts = Readonly<Record<string, string | number | boolean>>

export interface AccountPageExtension {
  facts?(account: { authUserId: string; email: string }): Promise<AccountFacts>
}

/** The shape of an `accounts` extension that tells « Mon compte » about the account. */
export function isAccountPageExtension(value: unknown): value is { page: AccountPageExtension } {
  if (typeof value !== 'object' || value === null) return false
  const page: unknown = Reflect.get(value, 'page')
  return typeof page === 'object' && page !== null
}

/** Every module's facts about the account, in one object (a later module wins on a shared key). */
export async function accountFacts(
  extensions: readonly AccountPageExtension[],
  account: { authUserId: string; email: string },
): Promise<AccountFacts> {
  let facts: AccountFacts = {}
  for (const extension of extensions)
    facts = { ...facts, ...((await extension.facts?.(account)) ?? {}) }
  return facts
}
