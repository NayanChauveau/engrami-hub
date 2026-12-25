import { type AdminMenu, DEFAULT_ADMIN_MENU } from '@/core/payload/admin-groups'

/**
 * Default of the `@slot/admin-menu` slot: the administration menu of the site (its groups in
 * order, those shown closed, and where the starter's entries go and what they are called). The
 * starter's groups, all open. A site with its own groups (Artistes, Ventes…) declares
 * them in src/site/slots/admin-menu.ts, exporting `adminMenu`; tests/admin-navigation.test.ts
 * then checks every visible entry against it.
 */
export const adminMenu: AdminMenu = DEFAULT_ADMIN_MENU
