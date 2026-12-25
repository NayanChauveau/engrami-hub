import type { MaintenancePageProps } from '@/core/ui/Maintenance'
import { messages } from '@/core/i18n/messages'
import { site } from '@/core/site'
import { SiteFrame } from '@/site/SiteChrome'

/**
 * Engrami's maintenance page (`@slot/MaintenancePage`): the core's text inside the site's frame,
 * which holds `<main>`, without an account entry nor navigation (no session is read for a visitor
 * kept out).
 */
export function MaintenancePage({ locale, text }: MaintenancePageProps) {
  const t = messages[locale]
  return (
    <SiteFrame locale={locale} viewer={null} navigation={false}>
      <div className="state-screen">
        <p className="eyebrow">{site.identity.displayName}</p>
        <h1>{t.maintenanceTitle}</h1>
        <p>{text}</p>
      </div>
    </SiteFrame>
  )
}
