import type { CollectionConfig } from 'payload'
import { isAdmin } from '@/core/payload/access'
import { never } from './access'

/**
 * The round trip to GitHub of one linking: random, bound to a customer and a deck, valid 10
 * minutes, used once by the callback, then once more by the pick when several repositories
 * qualify (their list waits here, never in an address). Only the token's hash is stored.
 */
export const GithubLinkStates: CollectionConfig = {
  slug: 'github-link-states',
  labels: { singular: 'État de liaison GitHub', plural: 'États de liaison GitHub' },
  admin: { group: 'Decks', hidden: true },
  access: { read: ({ req }) => isAdmin(req), create: never, update: never, delete: never },
  fields: [
    {
      name: 'tokenHash',
      type: 'text',
      required: true,
      unique: true,
      access: { read: never },
    },
    { name: 'customer', type: 'relationship', relationTo: 'customers', required: true },
    { name: 'deck', type: 'relationship', relationTo: 'decks', required: true },
    { name: 'expiresAt', type: 'date', required: true, index: true },
    { name: 'usedAt', type: 'date' },
    { name: 'pickedAt', type: 'date' },
    { name: 'repositories', type: 'json', access: { read: never } },
  ],
}
