import { ADMIN_ICON } from '@/core/admin/graphics'
import { site } from '@/core/site'

// The site's own name and icon in the administration, instead of Payload's: the login page logo
// (graphics.Logo) and the navigation icon (graphics.Icon).

export function SiteLogo() {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.75rem' }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- A small static SVG; next/image adds nothing. */}
      <img src={ADMIN_ICON} alt="" width={40} height={40} />
      <span style={{ fontSize: '1.5rem', fontWeight: 600 }}>{site.identity.displayName}</span>
    </span>
  )
}

export function SiteIcon() {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- A small static SVG; next/image adds nothing.
    <img src={ADMIN_ICON} alt={site.identity.displayName} width={24} height={24} />
  )
}
