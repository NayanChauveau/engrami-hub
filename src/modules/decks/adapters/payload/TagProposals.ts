import type { CollectionConfig } from 'payload'
import { isAdmin } from '@/core/payload/access'
import { never } from './access'

/**
 * A visitor's proposal of a tag for a deck. One per (deck, tag, customer). Administrators read
 * them; written only by the tags use cases. Deleting the deck or the account deletes it (the
 * module's schema complements, so the account's deletion needs no step of its own).
 */
export const TagProposals: CollectionConfig = {
  slug: 'tag-proposals',
  labels: { singular: 'Proposition d’étiquette', plural: 'Propositions d’étiquettes' },
  admin: { group: 'Decks', defaultColumns: ['deck', 'tag', 'createdAt'] },
  access: { read: ({ req }) => isAdmin(req), create: never, update: never, delete: never },
  indexes: [{ fields: ['deck', 'tag', 'customer'], unique: true }],
  fields: [
    {
      name: 'deck',
      label: 'Deck',
      type: 'relationship',
      relationTo: 'decks',
      required: true,
      index: true,
    },
    {
      name: 'tag',
      label: 'Étiquette',
      type: 'relationship',
      relationTo: 'tags',
      required: true,
      index: true,
    },
    {
      name: 'customer',
      label: 'Compte',
      type: 'relationship',
      relationTo: 'customers',
      required: true,
      index: true,
      admin: { hidden: true },
    },
  ],
}
