import type { CollectionAfterDeleteHook, CollectionConfig } from 'payload'
import { isAdmin } from '@/core/payload/access'
import { tags } from '../../composition'
import { never } from './access'

const idOf = (value: unknown): number | null => {
  const id: unknown = typeof value === 'object' && value !== null ? Reflect.get(value, 'id') : value
  return typeof id === 'number'
    ? id
    : typeof id === 'string' && /^\d+$/.test(id)
      ? Number(id)
      : null
}

/**
 * An administrator deleted the row (moderation: one tag off one deck, even the author's last):
 * the tags use cases finish it in the same transaction, so a waiting tag takes the place and the
 * deck's catalogue row follows.
 */
const moderatedRemoval: CollectionAfterDeleteHook = async ({ doc, req }) => {
  const deck = idOf(Reflect.get(Object(doc), 'deck'))
  const tag = idOf(Reflect.get(Object(doc), 'tag'))
  if (deck === null || tag === null) return
  const row = await req.payload.findByID({
    collection: 'tags',
    id: tag,
    depth: 0,
    overrideAccess: true,
    req,
  })
  // The collection's access already let only administrators (or trusted server code) this far.
  await tags(req.payload, req).removeFromDeck(isAdmin(req) || !req.user, deck, row.slug)
}

/**
 * A tag on a deck: put by its author or accepted from the community's proposals. One per
 * (deck, tag). Public to read; written only by the tags use cases, except that an administrator
 * may delete one (moderation, see `moderatedRemoval`). Deleting the deck deletes it (the module's
 * schema complements).
 */
export const DeckTags: CollectionConfig = {
  slug: 'deck-tags',
  labels: { singular: 'Étiquette de deck', plural: 'Étiquettes de decks' },
  admin: {
    group: 'Decks',
    defaultColumns: ['deck', 'tag', 'source'],
    description:
      'Supprimer une ligne retire l’étiquette de ce deck seulement (même la dernière de l’auteur). Pour retirer un mot de tous les decks, bannissez l’étiquette.',
  },
  access: {
    read: () => true,
    create: never,
    update: never,
    delete: ({ req }) => isAdmin(req),
  },
  hooks: { afterDelete: [moderatedRemoval] },
  indexes: [{ fields: ['deck', 'tag'], unique: true }],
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
      name: 'tag',
      label: 'Étiquette',
      type: 'relationship',
      relationTo: 'tags',
      required: true,
      index: true,
    },
    {
      name: 'source',
      label: 'Origine',
      type: 'select',
      required: true,
      defaultValue: 'author',
      options: [
        { label: 'Auteur', value: 'author' },
        { label: 'Communauté', value: 'community' },
      ],
    },
  ],
}
