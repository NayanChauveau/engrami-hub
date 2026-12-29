import type { CollectionConfig } from 'payload'
import { isAdmin } from '@/core/payload/access'
import { never } from './access'

/**
 * « Recevoir les corrections »: the GitHub repository a deck's learners' corrections are sent to
 * (one per deck). Administrators read them; nobody writes them through Payload's API: they go
 * through the GitHub links use cases, after GitHub confirmed the author administers the repository.
 */
export const DeckGithubLinks: CollectionConfig = {
  slug: 'deck-github-links',
  labels: { singular: 'Lien GitHub de deck', plural: 'Liens GitHub de decks' },
  admin: { group: 'Decks', defaultColumns: ['deck', 'owner', 'name', 'broken'] },
  access: {
    read: ({ req }) => isAdmin(req),
    create: never,
    update: never,
    delete: ({ req }) => isAdmin(req),
  },
  fields: [
    {
      name: 'deck',
      label: 'Deck',
      type: 'relationship',
      relationTo: 'decks',
      required: true,
      unique: true,
    },
    { name: 'installation', label: 'Installation GitHub', type: 'number', required: true },
    { name: 'repositoryId', label: 'Dépôt (id GitHub)', type: 'number', required: true },
    { name: 'owner', label: 'Propriétaire', type: 'text', required: true },
    { name: 'name', label: 'Dépôt', type: 'text', required: true },
    { name: 'ownerId', label: 'Propriétaire (id GitHub)', type: 'number', required: true },
    { name: 'defaultBranch', label: 'Branche par défaut', type: 'text', required: true },
    { name: 'private', label: 'Dépôt privé', type: 'checkbox', defaultValue: false },
    { name: 'linkedAt', label: 'Relié le', type: 'date', required: true },
    { name: 'linkedBy', label: 'Relié par', type: 'relationship', relationTo: 'customers' },
    {
      name: 'broken',
      label: 'Lien cassé',
      type: 'select',
      options: [
        { label: 'App désinstallée', value: 'uninstalled' },
        { label: 'Issues désactivées', value: 'issues_disabled' },
      ],
    },
  ],
}
