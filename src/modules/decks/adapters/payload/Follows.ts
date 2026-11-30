import type { CollectionConfig } from 'payload'
import { isAdmin } from '@/core/payload/access'
import { never } from './access'

/**
 * A visitor following one edition of a deck (« Suivre dans Anki »). One per (customer, edition);
 * administrators read them, nobody writes them through Payload's API: the site's actions and the
 * add-on's API go through the follows use cases. Deleting the account deletes its follows; hiding
 * a deck keeps them (they are listed « retiré »).
 */
export const Follows: CollectionConfig = {
  slug: 'follows',
  labels: { singular: 'Suivi', plural: 'Suivis' },
  admin: { group: 'Anki', defaultColumns: ['customer', 'edition', 'createdAt'] },
  access: { read: ({ req }) => isAdmin(req), create: never, update: never, delete: never },
  indexes: [{ fields: ['customer', 'edition'], unique: true }],
  fields: [
    {
      name: 'customer',
      label: 'Compte',
      type: 'relationship',
      relationTo: 'customers',
      required: true,
      index: true,
    },
    {
      name: 'edition',
      label: 'Édition',
      type: 'relationship',
      relationTo: 'editions',
      required: true,
      index: true,
    },
  ],
}
