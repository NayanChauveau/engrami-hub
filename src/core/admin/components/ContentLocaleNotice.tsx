'use client'
import { useConfig, useLocale } from '@payloadcms/ui'
import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'

/**
 * Payload keeps the last content language chosen: after a translation, every page stays in it.
 * Said at the top of every page, with the way back to the main language.
 */
export function ContentLocaleNotice() {
  const locale = useLocale()
  const { config } = useConfig()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const localization = config.localization
  if (!localization || locale.code === localization.defaultLocale) return null
  const main = localization.locales.find((entry) => entry.code === localization.defaultLocale)
  // « Anglais » (config.ts, languageName) → « anglais » in a sentence.
  const name = (entry: { code: string; label?: unknown } | undefined) =>
    (typeof entry?.label === 'string' ? entry.label : (entry?.code ?? '')).toLowerCase()
  const params = new URLSearchParams(searchParams.toString())
  params.set('locale', localization.defaultLocale)
  return (
    <div
      role="status"
      style={{
        padding: '0.5rem 1rem',
        background: 'var(--theme-warning-100)',
        color: 'var(--theme-warning-800)',
        borderBottom: '1px solid var(--theme-warning-300)',
        fontSize: '0.875rem',
      }}
    >
      Vous modifiez le contenu en <strong>{name(locale)}</strong>.{' '}
      <Link href={`${pathname}?${params.toString()}`}>Revenir en {name(main)}</Link>
    </div>
  )
}
