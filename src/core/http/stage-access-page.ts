import { textes } from '@/core/i18n/textes'
import type { Locale } from '@/core/i18n/locales'
import { ACCESS_PATH, retryAt, retryTime, safeNext } from './stage-access'

/**
 * The access page of a preproduction stage, without any look (refonte du kit, K6a): what it
 * shows, read from the address the proxy sends back, and its words. A site's page (the
 * `@slot/StageAccessPage` slot) draws it with its own components.
 */

/** Why the access page shows again: a wrong code, too many from this address, or from everyone. */
export type StageAccessError = 'code' | 'attente' | 'ferme'

export interface StageAccessPageProps {
  locale: Locale
  /** Where the form posts (src/core/http/stage-access.ts, ACCESS_PATH). */
  action: string
  /** The page asked before the code, to go back to. */
  next: string
  error: StageAccessError | null
  /** When one must wait: the time to try again, already written (« 18 h 42 », Paris time). */
  retry?: string | null
}

export const stageAccessTexts = textes({
  fr: {
    title: 'Accès réservé',
    code: 'Code d’accès',
    submit: 'Entrer',
    code_error: 'Ce code n’est pas le bon.',
    attente: 'Trop d’essais. Réessayez dans un quart d’heure.',
    ferme: 'Trop d’essais. Réessayez dans une heure.',
    retry: (time: string) => `Trop d’essais. Réessayez à ${time}.`,
  },
  en: {
    title: 'Restricted access',
    code: 'Access code',
    submit: 'Enter',
    code_error: 'This code is not right.',
    attente: 'Too many attempts. Try again in a quarter of an hour.',
    ferme: 'Too many attempts. Try again in an hour.',
    retry: (time: string) => `Too many attempts. Try again at ${time} (Paris time).`,
  },
})

/** The page's message: a wrong code, or the wait, with its time when the proxy gave one. */
export function stageAccessMessage(
  t: {
    code_error: string
    attente: string
    ferme: string
    retry: (time: string) => string
  },
  error: StageAccessError | null,
  retry: string | null,
): string | undefined {
  if (!error) return undefined
  if (error === 'code') return t.code_error
  return retry ? t.retry(retry) : t[error]
}

const errors: readonly StageAccessError[] = ['code', 'attente', 'ferme']

/**
 * The page's props from the address: the error, the page to go back to (kept on this site), and
 * the time to try again from the proxy (`reessai`), only while it is still to come.
 */
export function stageAccessState(
  locale: Locale,
  query: Record<string, string | string[] | undefined>,
): StageAccessPageProps {
  const error = errors.find((value) => value === query['erreur']) ?? null
  const next = typeof query['suite'] === 'string' ? query['suite'] : '/'
  const at = error === 'attente' || error === 'ferme' ? retryAt(query['reessai']) : null
  return {
    locale,
    action: ACCESS_PATH,
    next: safeNext(next),
    error,
    retry: at ? retryTime(locale, at) : null,
  }
}
