import type { CollectionConfig } from 'payload'
import { isAdmin } from '@/core/payload/access'
import { DECK_REPORT_REASONS } from '../../domain/deck-report'
import { never } from './access'
import { deckReportsEndpoints } from './deck-reports-endpoints'

/**
 * A notice about a deck (« Signaler ce deck »), from anyone, signed in or not. Only
 * administrators read them; nobody writes them through Payload's API: they go through the deck
 * reports use cases. The contact is erased once the report is settled (or after 180 days), and a
 * settled report is deleted a year later (the daily `decks-reports-purge`). No account and no IP
 * address is kept with a report.
 */
export const DeckReports: CollectionConfig = {
  slug: 'deck-reports',
  labels: { singular: 'Signalement de deck', plural: 'Signalements de decks' },
  admin: { group: 'Decks', defaultColumns: ['deck', 'reason', 'outcome', 'createdAt'] },
  access: {
    read: ({ req }) => isAdmin(req),
    create: never,
    update: never,
    delete: ({ req }) => isAdmin(req),
  },
  endpoints: deckReportsEndpoints,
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
      name: 'reason',
      label: 'Motif',
      type: 'select',
      options: DECK_REPORT_REASONS.map((value) => ({ label: value, value })),
      required: true,
    },
    { name: 'work', label: 'Œuvre concernée', type: 'text', maxLength: 300 },
    { name: 'details', label: 'Précisions', type: 'textarea', maxLength: 2000 },
    {
      name: 'contact',
      label: 'Contact du signalant',
      type: 'email',
      admin: { description: 'Effacé quand le signalement est traité, ou après 180 jours.' },
    },
    { name: 'settledAt', label: 'Traité le', type: 'date', index: true },
    {
      name: 'outcome',
      label: 'Décision',
      type: 'select',
      options: [
        { label: 'Deck masqué', value: 'hidden' },
        { label: 'Ignoré', value: 'dismissed' },
      ],
    },
  ],
}
