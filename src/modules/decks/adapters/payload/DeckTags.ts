import type { CollectionConfig } from 'payload'
import { never } from './access'

/**
 * A tag on a deck: put by its author or accepted from the community's proposals. One per
 * (deck, tag). Public to read; written only by the tags use cases. Deleting the deck deletes it
 * (the module's schema complements).
 */
export const DeckTags: CollectionConfig = {
  slug: 'deck-tags',
  labels: { singular: 'Étiquette de deck', plural: 'Étiquettes de decks' },
  admin: { group: 'Decks', defaultColumns: ['deck', 'tag', 'source'] },
  access: { read: () => true, create: never, update: never, delete: never },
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
    {
      name: 'source',
      label: 'Origine',
      type: 'select',
      required: true,
      defaultValue: 'author',
      options: [
        { label: 'Auteur', value: 'author' },
        { label: 'Communauté', value: 'community' },
      ],
    },
  ],
}
