import type { CollectionConfig } from 'payload'
import { isAdmin } from '@/core/payload/access'
import { DECK_STAT_METRICS } from '../../domain/stats'
import { never } from './access'

/**
 * What the deck's author sees as statistics: one number per (deck, edition, day, metric), kept
 * indefinitely. Nothing identifying is stored. Administrators read; nobody writes through
 * Payload's API: the counter's flush and the nightly follows snapshot go through the stats store.
 */
export const DeckStats: CollectionConfig = {
  slug: 'deck-stats',
  labels: { singular: 'Statistique', plural: 'Statistiques' },
  admin: { group: 'Anki', defaultColumns: ['deck', 'edition', 'day', 'metric', 'count'] },
  access: { read: ({ req }) => isAdmin(req), create: never, update: never, delete: never },
  indexes: [{ fields: ['deck', 'edition', 'day', 'metric'], unique: true }],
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
      name: 'edition',
      label: 'Édition',
      type: 'relationship',
      relationTo: 'editions',
      required: true,
    },
    // Stored as `<day>T00:00:00.000Z`.
    { name: 'day', label: 'Jour', type: 'date', required: true },
    {
      name: 'metric',
      label: 'Mesure',
      type: 'select',
      options: [...DECK_STAT_METRICS],
      required: true,
    },
    {
      name: 'count',
      label: 'Nombre',
      type: 'number',
      required: true,
      min: 0,
      validate: (value: number | null | undefined) =>
        Number.isInteger(value) || 'Un nombre entier est attendu.',
    },
  ],
}
