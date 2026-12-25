import { ADMIN_GROUPS, type AdminMenu } from '@/core/payload/admin-groups'

/**
 * Engrami's administration menu (slot `@slot/admin-menu`): the starter's groups, then the decks
 * module's own, « Decks » (authors, decks, editions, versions, ratings) and « Anki » (connected
 * devices, follows), after them as before; every group open.
 */
export const adminMenu: AdminMenu = { groups: [...ADMIN_GROUPS, 'Decks', 'Anki'] }
