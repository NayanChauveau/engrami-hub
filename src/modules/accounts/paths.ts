/** The visitor account pages, under the same path in both languages (like `commande/`). */
export const accountPath = (locale: string) => `/${locale}/compte`
export const signInPath = (locale: string) => `/${locale}/compte/connexion`
export const deletedPath = (locale: string) => `/${locale}/compte/supprime`

/** The `error` of a deletion link that deleted nothing (no session, used or expired). */
export const deletionLinkError = 'deletion_link'

/** The `error` of a deletion link refused by Better Auth's rate limit. */
export const tooManyError = 'too_many'

/**
 * The `error` of a deletion link opened while something still stops the deletion (an extension of
 * the site's modules): the link is left unused, the account page says what to settle first.
 */
export const deletionBlockedError = 'deletion_blocked'

/** The errors a deletion link brings back to the account pages. */
export type DeletionLinkError =
  typeof deletionLinkError | typeof tooManyError | typeof deletionBlockedError

/** The deletion-link error of an address's `error`, if it is one. */
export const asDeletionLinkError = (error: string | undefined): DeletionLinkError | undefined =>
  error === deletionLinkError || error === tooManyError || error === deletionBlockedError
    ? error
    : undefined

/**
 * The query that brings a sign-in with a provider that did not work (refused, cancelled, address not
 * verified) back to the sign-in page, which says so (rule CPT-071). Better Auth adds its own `error`.
 */
export const providerFailureParam = 'echec'
const providers = ['google', 'apple'] as const
export type SignInProvider = (typeof providers)[number]

/** The provider of an address's `echec`, if it is one the site offers. */
export const providerFailureOf = (value: string | undefined | null): SignInProvider | null =>
  providers.find((provider) => provider === value) ?? null

/** Where Better Auth sends a sign-in with `provider` that did not work. */
export const providerErrorCallback = (
  locale: string,
  provider: SignInProvider,
  returnPath: string,
) =>
  `${signInPath(locale)}?${providerFailureParam}=${provider}&retour=${encodeURIComponent(returnPath)}`

/** The same, for Google. */
export const googleErrorCallback = (locale: string, returnPath: string) =>
  providerErrorCallback(locale, 'google', returnPath)

/** How a visitor signs in (CPT-075): a code by email always, a provider once linked. */
export type SignInMethod = 'email' | SignInProvider

/** Where a new account opened by Apple goes: « Mon compte », which asks the question if it applies (CPT-073). */
export const appleRelayParam = 'relais'
export const appleRelayPath = (locale: string) => `${accountPath(locale)}?${appleRelayParam}=apple`
