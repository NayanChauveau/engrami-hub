import type { CollectionConfig } from 'payload'
import { never } from './access'

/**
 * Which author holds which media file: one row per (author, sha256), created only once the hub
 * received the bytes from that author and hashed them itself (a media chunk, an edition archive),
 * or by the backfill from the author's versions. `referenced` once a version of the author lists
 * the file. The quota is the sum of `size` over the author's rows. Hidden from the admin, and
 * nobody reads or writes it through Payload's API: the holdings store writes it in SQL, in batches.
 */
export const MediaHoldings: CollectionConfig = {
  slug: 'media-holdings',
  labels: { singular: 'Média détenu', plural: 'Médias détenus' },
  admin: { hidden: true },
  access: { read: never, create: never, update: never, delete: never },
  indexes: [{ fields: ['author', 'sha256'], unique: true }],
  fields: [
    {
      name: 'author',
      label: 'Auteur',
      type: 'relationship',
      relationTo: 'authors',
      required: true,
      index: true,
    },
    { name: 'sha256', label: 'Empreinte SHA-256', type: 'text', required: true, index: true },
    { name: 'size', label: 'Taille (octets)', type: 'number', required: true, min: 0 },
    {
      name: 'referenced',
      label: 'Référencé par une version',
      type: 'checkbox',
      required: true,
      defaultValue: false,
    },
    { name: 'lastSeenAt', label: 'Vu pour la dernière fois le', type: 'date', required: true },
  ],
}
