import type { CollectionConfig } from 'payload'
import { isAdmin } from '@/core/payload/access'
import { never } from './access'
import { cardSuggestionsEndpoints } from './card-suggestions-endpoints'

/**
 * A learner's suggested fix, sent as a GitHub issue (« Suggérer une correction »). Only where the
 * issue is, which account sent it and the abuse report: no learner text is kept, the issue is the
 * record. Administrators read them; nobody writes them through Payload's API: they go through the
 * card suggestions use cases. The account is erased after 90 days and the row after a year (the
 * daily `decks-suggestions-purge`); a deleted account's rows lose it at once.
 */
export const CardSuggestions: CollectionConfig = {
  slug: 'card-suggestions',
  labels: { singular: 'Suggestion de correction', plural: 'Suggestions de correction' },
  admin: { group: 'Decks', defaultColumns: ['deck', 'guid', 'field', 'reportedAt', 'outcome'] },
  access: {
    read: ({ req }) => isAdmin(req),
    create: never,
    update: never,
    delete: ({ req }) => isAdmin(req),
  },
  endpoints: cardSuggestionsEndpoints,
  fields: [
    {
      name: 'deck',
      label: 'Deck',
      type: 'relationship',
      relationTo: 'decks',
      required: true,
      index: true,
    },
    { name: 'edition', label: 'Édition', type: 'text', required: true },
    { name: 'version', label: 'Version vue', type: 'text', required: true },
    { name: 'guid', label: 'Note (guid)', type: 'text', required: true },
    { name: 'field', label: 'Champ', type: 'text', required: true },
    {
      name: 'customer',
      label: 'Compte',
      type: 'relationship',
      relationTo: 'customers',
      index: true,
      admin: { description: 'Effacé après 90 jours, ou à la suppression du compte.' },
    },
    { name: 'issueNumber', label: 'Issue (numéro)', type: 'number' },
    { name: 'issueUrl', label: 'Issue (adresse)', type: 'text' },
    {
      name: 'reportTokenHash',
      label: 'Empreinte du jeton de signalement',
      type: 'text',
      required: true,
      index: true,
      access: { read: never },
      admin: { hidden: true },
    },
    { name: 'reportedAt', label: 'Signalée le', type: 'date', index: true },
    { name: 'reportNote', label: 'Note du signalement', type: 'textarea', maxLength: 1000 },
    { name: 'settledAt', label: 'Traitée le', type: 'date' },
    {
      name: 'outcome',
      label: 'Décision',
      type: 'select',
      options: [
        { label: 'Ignorée', value: 'dismissed' },
        { label: 'Compte bloqué', value: 'blocked' },
      ],
    },
  ],
}
