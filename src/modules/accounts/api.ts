/**
 * The public surface of accounts for the site's other modules, with `server.ts` and `domain/`: what
 * a module may import from accounts. Nothing here needs the server, so a client component may import
 * it too; what does (Better Auth, Payload, the emails) is in `server.ts`.
 */
export {
  accountPath,
  asDeletionLinkError,
  deletedPath,
  signInPath,
  type DeletionLinkError,
} from './paths'
export type {
  AccountDeletionExtension,
  DeletionAccount,
  DeletionBlocker,
} from './application/deletion-guard'
export type { AccountFacts, AccountPageExtension } from './application/account-page'
export type {
  AccountCreationExtension,
  CreatedAccount,
  EmailPage,
} from './application/account-creation'
/** @deprecated The library's own instance: a module goes through server.ts (accountById, stepUp…), doc 71. */
export type { Auth } from './adapters/better-auth/auth'
export type { StepUpOutcome } from './application/step-up'
export type { SignInMethodId } from './application/sign-in-methods'
export { SIGN_IN_METHOD_LABELS } from './application/sign-in-methods'
export type { AccountSessionsExtension, EndedSessions } from './application/account-sessions'
export type {
  AccountSecurityExtension,
  HeardSecurityEvent,
  SecurityEvent,
  SecurityEventKind,
} from './application/security-events'
export type { SessionClient, SessionDurations } from './application/session-policy'
export type { DeviceSession } from './adapters/better-auth/devices'
// The site's own sign-in by code (src/modules/accounts/site/, perSite): the other modules show it.
export { CodeSignIn } from './site/CodeSignIn'
// « Continuer avec Google / Apple », « ou » (CPT-071), for a module's page that signs in and
// comes back to itself (`returnPath`), such as a seller's registration (K3m).
export { ProviderSignIn } from './site/ProviderSignIn'
// The sign-in without any look (refonte du kit, K6a): a site's page draws them its own way.
export {
  codeDigits,
  isEmailAddress,
  RESEND_DELAY_MS,
  resendWait,
  signInProblemOf,
  useCodeSignIn,
  type CodeSignIn as CodeSignInState,
  type CodeSignInProblem,
} from './ui/use-code-sign-in'
export {
  magicLinkOutcomeOf,
  useMagicLinkSignIn,
  type MagicLinkOutcome,
  type MagicLinkSignIn,
} from './ui/use-magic-link-sign-in'
export { signInNotice } from './ui/sign-in-notice'
export {
  useAccountDeletion,
  useAccountSessions,
  type AccountDeletionState,
  type AccountDeletionStep,
  type AccountSessionsState,
} from './ui/use-account'
