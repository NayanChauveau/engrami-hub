import type { CollectionConfig } from 'payload'
import { isAdmin } from '@/core/payload/access'
import { never } from './access'

/**
 * The GitHub repository of a deck (one per deck): learners' corrections are sent to it as issues
 * (`suggestions`), and its GitHub Actions runs may publish the deck (`publishing`, from
 * `publishBranch` and the workflow file `publishWorkflow`). Administrators read them; nobody writes
 * them through Payload's API: they go through the GitHub links use cases, after GitHub confirmed
 * the author administers the repository.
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
      name: 'suggestions',
      label: 'Recevoir les corrections',
      type: 'checkbox',
      defaultValue: false,
    },
    { name: 'publishing', label: 'Publication vérifiée', type: 'checkbox', defaultValue: false },
    { name: 'publishBranch', label: 'Branche de publication', type: 'text', required: true },
    {
      name: 'publishWorkflow',
      label: 'Workflow de publication',
      type: 'text',
      required: true,
      defaultValue: 'deck.yml',
    },
    { name: 'lastVerifiedPublishAt', label: 'Dernière publication vérifiée', type: 'date' },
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
