import { textes } from './textes'
import type { Locale } from './locales'
import { site } from '../site'

export const legalPageKeys = ['legalNotice', 'terms', 'privacy'] as const
export type LegalPageKey = (typeof legalPageKeys)[number]

/** The two kinds of terms (site.config.json `legal.terms`): of sale, or of use without a sale. */
export type TermsKind = 'sale' | 'use'

/** The address of the terms, per kind and language: both have their route, the unused one redirects. */
export const TERMS_SLUGS: Record<TermsKind, Record<Locale, string>> = {
  sale: { fr: 'conditions-generales-de-vente', en: 'terms-of-sale' },
  use: { fr: 'conditions-generales-d-utilisation', en: 'terms-of-use' },
}

/** Their names, plain: legalLabels below passes them through textes (the pseudo-language) once. */
export const termsLabels: Record<TermsKind, Record<Locale, string>> = {
  sale: { fr: 'Conditions générales de vente', en: 'Terms of sale' },
  use: { fr: 'Conditions générales d’utilisation', en: 'Terms of use' },
}

/** This site's kind of terms: of sale unless it says otherwise. */
export const termsKind: TermsKind = site.legal?.terms ?? 'sale'

/** Public URL segment of each legal page, per language. */
export const legalSlugs: Record<Locale, Record<LegalPageKey, string>> = {
  fr: {
    legalNotice: 'mentions-legales',
    terms: TERMS_SLUGS[termsKind].fr,
    privacy: 'confidentialite',
  },
  en: { legalNotice: 'legal-notice', terms: TERMS_SLUGS[termsKind].en, privacy: 'privacy' },
}

export const legalLabels: Record<Locale, Record<LegalPageKey, string>> = textes({
  fr: {
    legalNotice: 'Mentions légales',
    terms: termsLabels[termsKind].fr,
    privacy: 'Confidentialité',
  },
  en: { legalNotice: 'Legal notice', terms: termsLabels[termsKind].en, privacy: 'Privacy' },
})

export function legalPath(locale: Locale, key: LegalPageKey): string {
  return `/${locale}/${legalSlugs[locale][key]}`
}

export function legalPageFromSlug(locale: Locale, slug: string): LegalPageKey | null {
  return legalPageKeys.find((key) => legalSlugs[locale][key] === slug) ?? null
}
