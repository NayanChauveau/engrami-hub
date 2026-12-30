import type { CollectionConfig } from 'payload'
import { adminOrOwner, never } from './access'
import { provenanceFields } from './provenance-fields'

/**
 * A version received for an edition. Immutable: created by the publish use case (access
 * overridden), never updated nor deleted through the API. One exception, outside the API: `source`
 * may be filled once, from empty, by a verified publish of the same content (`attachSource`).
 */
export const Versions: CollectionConfig = {
  slug: 'versions',
  labels: { singular: 'Version', plural: 'Versions' },
  admin: {
    group: 'Decks',
    useAsTitle: 'version',
    defaultColumns: ['version', 'edition', 'receivedAt'],
  },
  access: {
    read: adminOrOwner('edition.deck.author.customer'),
    create: never,
    update: never,
    delete: never,
  },
  indexes: [{ fields: ['edition', 'version'], unique: true }],
  fields: [
    {
      name: 'edition',
      label: 'Édition',
      type: 'relationship',
      relationTo: 'editions',
      required: true,
      index: true,
    },
    { name: 'version', label: 'Version', type: 'text', required: true },
    { name: 'receivedAt', label: 'Reçue le', type: 'date', required: true },
    {
      // name, description, languages, license, homepage, note count, size, folded search text.
      name: 'summary',
      label: 'Résumé',
      type: 'json',
      required: true,
    },
    {
      // The deck page's preview: at most 5 notes, their notetypes and media (domain/preview.ts),
      // kept here so that a page view never reads the whole deck.json.
      name: 'preview',
      label: 'Aperçu',
      type: 'json',
    },
    {
      // File name → { sha256, size }, for deck.json and every media file.
      name: 'files',
      label: 'Fichiers',
      type: 'json',
      required: true,
    },
    { name: 'deckJsonSha256', label: 'Empreinte de deck.json', type: 'text', required: true },
    {
      // sha256 of what the version gives subscribers (domain/content.ts): a publish whose content
      // equals the edition's latest version is `unchanged`. Empty on versions received before it.
      name: 'contentSha256',
      label: 'Empreinte du contenu',
      type: 'text',
    },
    {
      // Where a verified publish (GitHub Actions, OIDC) built it; empty for a deck token publish.
      name: 'source',
      label: 'Provenance vérifiée',
      type: 'group',
      fields: provenanceFields(false),
    },
  ],
}
