/**
 * The ways to sign in (connexion pour 5 ans, doc 71 of the cadrage, série K2; rule CPT-097): each
 * one is an option of the site, listed in `site.config.json` (`modules.accounts.methods`), in the
 * order the sign-in screen shows them. A way that is not listed is closed: nothing shows it, and
 * its routes do not exist. The code by email is always there: it is the way that always works and
 * the way back into an account (CPT-100). Without a list, the site keeps what it had before: the
 * code, the link, and Google and Apple once their credentials are set.
 *
 * Nothing here knows the library: its routes and plugins are in adapters/better-auth/methods.ts.
 */

/** Every way the kit knows; a new one is added here, with its adapter, and passes the contract. */
export const SIGN_IN_METHOD_IDS = [
  'email-code',
  'email-link',
  'google',
  'apple',
  'passkey',
] as const

export type SignInMethodId = (typeof SIGN_IN_METHOD_IDS)[number]

/** The way that is always open, first when the list leaves it out. */
export const ALWAYS_OPEN: SignInMethodId = 'email-code'

/** What a site had before the list: every way, each still waiting for its credentials. */
export const DEFAULT_METHODS: readonly SignInMethodId[] = [
  'email-code',
  'email-link',
  'google',
  'apple',
]

/** How each way is named on « Mon compte » (CPT-075, CPT-103), in the kit's two languages. */
export const SIGN_IN_METHOD_LABELS: Readonly<
  Record<SignInMethodId, Readonly<Record<'fr' | 'en', string>>>
> = {
  'email-code': { fr: 'Code par email', en: 'Email code' },
  'email-link': { fr: 'Lien par email', en: 'Email link' },
  google: { fr: 'Google', en: 'Google' },
  apple: { fr: 'Apple', en: 'Apple' },
  passkey: { fr: 'Passkey', en: 'Passkey' },
}

/**
 * The ways open on this site, in their order: those listed (or, without a list, the default ones)
 * that are ready (their credentials set). The code by email is always among them: listed where
 * the site put it, else first.
 */
export function openMethods(
  listed: readonly SignInMethodId[] | undefined,
  ready: (method: SignInMethodId) => boolean,
): SignInMethodId[] {
  const wanted = [...new Set(listed ?? DEFAULT_METHODS)]
  const withCode = wanted.includes(ALWAYS_OPEN) ? wanted : [ALWAYS_OPEN, ...wanted]
  return withCode.filter((method) => method === ALWAYS_OPEN || ready(method))
}
