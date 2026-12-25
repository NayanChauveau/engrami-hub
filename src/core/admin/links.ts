/**
 * A page of the site's own in the administration menu (`links` of `@slot/admin-menu`), shown after the
 * collections and globals: a roadmap, a report… The page itself is the site's (a route under
 * /admin, which keeps the administration's headers: noindex, CSP); it checks access on its own.
 */
export interface AdminLink {
  /** Same-origin path, under /admin. */
  href: `/admin/${string}`
  label: string
}

/** Only same-origin administration paths: a link of the menu never leaves the site. */
export function assertAdminLinks(links: readonly AdminLink[]): void {
  for (const link of links)
    if (!/^\/admin\/[a-z0-9][a-z0-9/-]*$/.test(link.href) || !link.label.trim())
      throw new Error(`Lien de l’administration invalide : ${JSON.stringify(link)}`)
}
