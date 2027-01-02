/**
 * Passkeys (connexion pour 5 ans, doc 71, série K4; rules CPT-098 to CPT-101, CPT-103 to CPT-105):
 * what the module decides about them, without the library. A passkey is added to an account that
 * exists, never opens one (CPT-100); adding one asks for a recent sign-in, else a code by email
 * first (CPT-101); each one is listed with its name, when it was added and when it last served.
 */
import { checkStepUp, grantStepUp, heldStepUpGrant, issueStepUp, type StepUpDeps } from './step-up'
import { requestLocale, type AccountEmails, type LocaleSettings } from './sign-in-link'

/** « Connexion récente » (constant connexion-recente, CPT-101): ten minutes since the sign-in. */
export const RECENT_SIGN_IN_SECONDS = 600

/** The purpose of the code asked before a passkey is added, among the confirmation codes. */
export const PASSKEY_STEP_UP = 'passkey'

/** Whether a session opened recently enough to add a passkey without a code. */
export const recentSignIn = (openedAt: Date | string, now: Date): boolean =>
  now.getTime() - new Date(openedAt).getTime() < RECENT_SIGN_IN_SECONDS * 1000

/**
 * The name a new passkey gets (CPT-101: the kind of device, that the person can change): the
 * device of the session that adds it (« iPhone » of « iPhone · Safari »), else « Passkey ».
 */
export function passkeyName(device: string | null | undefined): string {
  const kind = device?.split(' · ')[0]?.trim()
  return kind ? kind.slice(0, 60) : 'Passkey'
}

/**
 * The module's passkey rules as the Better Auth bridge asks for them (its `PasskeyDeps`): a recent
 * sign-in, the name of a new passkey, and the code by email before one is added (CPT-101), a
 * confirmation code of purpose `passkey` whose right answer opens the gesture for that session.
 */
export function passkeyRules(
  stepUp: () => StepUpDeps,
  emails: Pick<AccountEmails, 'sendPasskeyCode'>,
  locales: LocaleSettings,
) {
  return {
    recent: recentSignIn,
    nameOf: passkeyName,
    sendCode: async (user: { id: string; email: string }, acceptLanguage: string | null) =>
      emails.sendPasskeyCode({
        to: user.email,
        locale: requestLocale(acceptLanguage, locales),
        code: await issueStepUp(stepUp(), user.id, PASSKEY_STEP_UP),
      }),
    check: (authUserId: string, code: string) =>
      checkStepUp(stepUp(), authUserId, PASSKEY_STEP_UP, code),
    grant: (authUserId: string, sessionId: string) =>
      grantStepUp(stepUp(), authUserId, PASSKEY_STEP_UP, sessionId),
    held: (authUserId: string, sessionId: string) =>
      heldStepUpGrant(stepUp(), authUserId, PASSKEY_STEP_UP, sessionId),
  }
}

/**
 * CPT-098: « Se connecter avec Face ID la prochaine fois ? » is due where the site opens passkeys,
 * for a session opened less than ten minutes ago (the device then adds one without a code).
 */
export const passkeyOfferDueFor = (
  open: boolean,
  session: { createdAt: Date | string } | null | undefined,
  now: Date,
): boolean =>
  open && session !== null && session !== undefined && recentSignIn(session.createdAt, now)
