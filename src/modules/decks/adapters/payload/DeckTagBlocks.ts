import type { CollectionConfig } from 'payload'
import { isAdmin } from '@/core/payload/access'
import { never } from './access'

/**
 * A tag the author refused for their deck: the community cannot propose it again. One per
 * (deck, tag). Administrators read them; written only by the tags use cases.
 */
export const DeckTagBlocks: CollectionConfig = {
  slug: 'deck-tag-blocks',
  labels: { singular: 'Étiquette refusée', plural: 'Étiquettes refusées' },
  admin: { group: 'Decks', defaultColumns: ['deck', 'tag', 'createdAt'] },
  access: { read: ({ req }) => isAdmin(req), create: never, update: never, delete: never },
  indexes: [{ fields: ['deck', 'tag'], unique: true }],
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
  ],
}
