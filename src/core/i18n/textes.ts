import { pseudoTexts } from '@packages/i18n/src/pseudo.ts'

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- the type of process.env, as Next writes it
  namespace NodeJS {
    interface ProcessEnv {
      /** « 1 »: the site speaks the pseudo-language (src/core/i18n/textes.ts), outside production. */
      NEXT_PUBLIC_PSEUDO_LANGUE?: string
    }
  }
}

/** On only when asked, and never in production. */
export const pseudoOn = (nodeEnv: string | undefined, asked: string | undefined) =>
  nodeEnv !== 'production' && asked === '1'

/**
 * The site's texts in the pseudo-language when the server starts with NEXT_PUBLIC_PSEUDO_LANGUE=1
 * (a site's pseudo-language journey), never in production. NEXT_PUBLIC_, read with a dot:
 * next dev writes its value into the client code, so a client component speaks it too.
 */
const on = pseudoOn(process.env.NODE_ENV, process.env.NEXT_PUBLIC_PSEUDO_LANGUE)

/** A module's French and English texts, as they are, or in the pseudo-language for its test. */
export function textes<T extends { fr: unknown; en: unknown }>(texts: T, pseudo = on): T {
  return pseudo ? pseudoTexts(texts) : texts
}
