/**
 * What each way to sign in brings to Better Auth (doc 71, série K2; CPT-097): its plugins and its
 * providers. A closed way brings nothing, so its routes do not exist (404), whatever calls them.
 * The ids are the module's (application/sign-in-methods.ts), repeated as text: this bridge imports
 * nothing of the module. The contract test (tests/support/sign-in-method-contract.ts) checks every
 * way against this table.
 */
export const METHOD_PIECES: Readonly<
  Record<string, { plugins: readonly string[]; providers: readonly string[] }>
> = {
  'email-code': { plugins: ['email-otp'], providers: [] },
  'email-link': { plugins: ['magic-link'], providers: [] },
  google: { plugins: [], providers: ['google'] },
  apple: { plugins: ['apple-relay'], providers: ['apple'] },
  // A passkey (CPT-098 to CPT-101, K4): only where the site lists it, never by default.
  passkey: { plugins: ['passkey'], providers: [] },
}

/**
 * Whether a way is open: listed by the module (its open ways, ready ones only), or, without a list
 * (the options alone: migration diff, scripts), every way, each still behind its credentials.
 */
export const methodOpen = (methods: readonly string[] | undefined, method: string): boolean =>
  methods === undefined || methods.includes(method)
