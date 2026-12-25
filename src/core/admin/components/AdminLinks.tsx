import type { ReactNode } from 'react'
import { type AdminLink, assertAdminLinks } from '@/core/admin/links'

/**
 * The site's own pages (`links` of `@slot/admin-menu`, passed by `buildSiteConfig`) at the end of the
 * administration menu, drawn like Payload's own entries (`nav__link`). Plain links: each page is a
 * route of the site.
 */
export function AdminLinks({ links = [] }: { links?: readonly AdminLink[] }): ReactNode {
  assertAdminLinks(links)
  if (!links.length) return null
  return (
    <div className="admin-links">
      {links.map((link) => (
        <a className="nav__link" href={link.href} key={link.href}>
          <span className="nav__link-label">{link.label}</span>
        </a>
      ))}
    </div>
  )
}
