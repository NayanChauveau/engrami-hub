import type { CollectionConfig } from 'payload'
import { isAdmin } from '@/core/payload/access'
import { REPORT_REASONS } from '../../application/ratings'
import { never } from './access'

/**
 * A visitor reporting a rating. One per (rating, person). Administrators read and delete them;
 * nobody writes them through Payload's API: the reports go through the ratings use cases.
 */
export const RatingReports: CollectionConfig = {
  slug: 'rating-reports',
  labels: { singular: 'Signalement d’avis', plural: 'Signalements d’avis' },
  admin: { group: 'Decks', defaultColumns: ['rating', 'reason', 'handledAt', 'createdAt'] },
  access: {
    read: ({ req }) => isAdmin(req),
    create: never,
    update: never,
    delete: ({ req }) => isAdmin(req),
  },
  indexes: [{ fields: ['rating', 'person'], unique: true }],
  fields: [
    {
      name: 'rating',
      label: 'Avis',
      type: 'relationship',
      relationTo: 'ratings',
      required: true,
      index: true,
    },
    {
      name: 'person',
      label: 'Compte',
      type: 'relationship',
      relationTo: 'customers',
      admin: { hidden: true },
      required: true,
      index: true,
    },
    {
      name: 'reason',
      label: 'Motif',
      type: 'select',
      options: REPORT_REASONS.map((value) => ({ label: value, value })),
      required: true,
    },
    { name: 'note', label: 'Note', type: 'textarea', maxLength: 500 },
    { name: 'handledAt', label: 'Traité le', type: 'date', index: true },
  ],
}
