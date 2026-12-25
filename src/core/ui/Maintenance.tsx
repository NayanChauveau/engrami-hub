import type { ReactNode } from 'react'
import type { Locale } from '@/core/i18n/locales'
import { messages } from '@/core/i18n/messages'
import { site } from '@/core/site'

export interface MaintenancePageProps {
  locale: Locale
  /** The site's own maintenance message (`maintenanceText` of `src/site/messages.ts`). */
  text: string
}

/**
 * The core's maintenance page, shown to visitors instead of every public page while the site is in
 * maintenance. A site draws its own with `src/site/slots/MaintenancePage.tsx` (`@slot/*`).
 */
export function MaintenancePage({ locale, text }: MaintenancePageProps): ReactNode {
  const t = messages[locale]
  return (
    <main className="state-screen">
      <p className="eyebrow">{site.identity.displayName}</p>
      <h1>{t.maintenanceTitle}</h1>
      <p>{text}</p>
    </main>
  )
}

/** Reminder for signed-in administrators: they see the real site, visitors do not. */
export function MaintenanceBanner({ locale }: { locale: Locale }) {
  return (
    <p className="maintenance-banner" role="status">
      {messages[locale].maintenanceBanner}
    </p>
  )
}
