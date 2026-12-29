import type { CollectionConfig } from 'payload'
import { isAdmin } from '@/core/payload/access'
import { never } from './access'

/**
 * An account the editor forbade to suggest fixes (after an abuse report). One row per account;
 * a deleted account's row goes with it. Written only by the card suggestions use cases.
 */
export const SuggestionBlocks: CollectionConfig = {
  slug: 'suggestion-blocks',
  labels: { singular: 'Compte bloqué (suggestions)', plural: 'Comptes bloqués (suggestions)' },
  admin: { group: 'Decks', defaultColumns: ['customer', 'reason', 'at'] },
  access: {
    read: ({ req }) => isAdmin(req),
    create: never,
    update: never,
    delete: ({ req }) => isAdmin(req),
  },
  fields: [
    {
      name: 'customer',
      label: 'Compte',
      type: 'relationship',
      relationTo: 'customers',
      required: true,
      unique: true,
    },
    { name: 'reason', label: 'Motif', type: 'textarea', required: true, maxLength: 1000 },
    { name: 'at', label: 'Le', type: 'date', required: true },
  ],
}
