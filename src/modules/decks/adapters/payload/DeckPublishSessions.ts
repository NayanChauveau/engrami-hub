import type { CollectionConfig } from 'payload'
import { isAdmin } from '@/core/payload/access'
import { never } from './access'
import { provenanceFields } from './provenance-fields'

/**
 * The short-lived publish sessions of verified publishing: a GitHub Actions run traded its OIDC
 * token for an `ens_` token, valid 60 minutes for one deck. Only the token's sha256 is stored; the
 * OIDC token's `jti` is unique, so the same OIDC token is exchanged once. Administrators read them;
 * nobody writes them through Payload's API (the publish sessions store does, in SQL). A revoked
 * session is marked, never deleted before it expires: the purge deletes expired rows only.
 */
export const DeckPublishSessions: CollectionConfig = {
  slug: 'deck-publish-sessions',
  labels: { singular: 'Session de publication', plural: 'Sessions de publication' },
  admin: { group: 'Decks', hidden: true },
  access: { read: ({ req }) => isAdmin(req), create: never, update: never, delete: never },
  fields: [
    { name: 'deck', label: 'Deck', type: 'relationship', relationTo: 'decks', required: true },
    {
      name: 'tokenHash',
      type: 'text',
      required: true,
      unique: true,
      access: { read: never },
    },
    { name: 'jti', type: 'text', required: true, unique: true, access: { read: never } },
    { name: 'expiresAt', label: 'Expire le', type: 'date', required: true, index: true },
    // Set when the deck is unlinked, linked to another repository or stops publishing: the token
    // stops working at once, and the row (its `jti`) stays until it expires, so the same OIDC
    // token cannot be exchanged again.
    { name: 'revokedAt', label: 'Révoquée le', type: 'date' },
    { name: 'source', label: 'Provenance', type: 'group', fields: provenanceFields(true) },
  ],
}
