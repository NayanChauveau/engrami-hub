import type { CollectionConfig } from 'payload'
import { isAdmin } from '@/core/payload/access'

/**
 * A word that describes decks (« anatomie », « droit »). Public to read; the administrator
 * manages the list (merge a duplicate into another tag, ban a word); the tags of a deck are
 * written by the tags use cases. A merged tag stays, pointing to the one that replaces it, so the
 * old links keep working.
 */
export const Tags: CollectionConfig = {
  slug: 'tags',
  labels: { singular: 'Étiquette', plural: 'Étiquettes' },
  admin: { group: 'Decks', useAsTitle: 'label', defaultColumns: ['label', 'slug', 'bannedAt'] },
  access: {
    read: () => true,
    create: ({ req }) => isAdmin(req),
    update: ({ req }) => isAdmin(req),
    delete: ({ req }) => isAdmin(req),
  },
  fields: [
    { name: 'slug', label: 'Identifiant', type: 'text', required: true, unique: true },
    { name: 'label', label: 'Libellé', type: 'text', required: true },
    {
      name: 'mergedInto',
      label: 'Fusionnée dans',
      type: 'relationship',
      relationTo: 'tags',
      admin: { description: 'Les decks de cette étiquette sont rangés sous celle-ci.' },
    },
    {
      name: 'bannedAt',
      label: 'Bannie le',
      type: 'date',
      admin: { description: 'Une étiquette bannie ne peut plus être proposée ni ajoutée.' },
    },
  ],
}
