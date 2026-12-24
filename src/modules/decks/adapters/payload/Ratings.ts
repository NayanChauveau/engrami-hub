import type { CollectionConfig, Field } from 'payload'
import { isAdmin } from '@/core/payload/access'
import { never } from './access'

const locked = { update: never }

/**
 * A visitor's rating of a subject (a deck): stars and a short comment, with the owner's answer.
 * One per (subject, person); the unique index also lets two first saves at once end in one row.
 * `person` is null once the account is deleted (NULLs are distinct), the `name` link stays.
 * Written only by the ratings use cases; the administrator can only hide or show a rating.
 */
export const Ratings: CollectionConfig = {
  slug: 'ratings',
  labels: { singular: 'Avis', plural: 'Avis' },
  admin: {
    group: 'Decks',
    defaultColumns: ['subject', 'name', 'stars', 'hidden', 'createdAt'],
  },
  access: {
    read: ({ req }) => isAdmin(req),
    create: never,
    update: ({ req }) => isAdmin(req),
    delete: ({ req }) => isAdmin(req),
  },
  indexes: [{ fields: ['subject', 'person'], unique: true }],
  hooks: {
    // The reports' foreign key to the rating is not null: they go first, in the same transaction.
    beforeDelete: [
      async ({ req, id }) => {
        await req.payload.delete({
          collection: 'rating-reports',
          where: { rating: { equals: id } },
          req,
          overrideAccess: true,
        })
      },
    ],
  },
  fields: [
    {
      name: 'subject',
      label: 'Deck',
      type: 'relationship',
      relationTo: 'decks',
      required: true,
      index: true,
      access: locked,
    },
    {
      name: 'person',
      label: 'Compte',
      type: 'relationship',
      relationTo: 'customers',
      index: true,
      access: locked,
    },
    {
      name: 'name',
      label: 'Pseudo',
      type: 'relationship',
      relationTo: 'authors',
      required: true,
      access: locked,
    },
    {
      name: 'stars',
      label: 'Étoiles',
      type: 'number',
      required: true,
      min: 1,
      max: 5,
      validate: (value: number | null | undefined) =>
        Number.isInteger(value) || 'Un nombre entier de 1 à 5.',
      access: locked,
    },
    { name: 'body', label: 'Commentaire', type: 'textarea', maxLength: 1000, access: locked },
    { name: 'answer', label: 'Réponse', type: 'textarea', maxLength: 1000, access: locked },
    { name: 'answeredAt', label: 'Répondu le', type: 'date', access: locked },
    { name: 'hidden', label: 'Masqué', type: 'checkbox', defaultValue: false, index: true },
    {
      name: 'hiddenReason',
      label: 'Raison du masquage',
      type: 'textarea',
      admin: { description: 'Visible par les administrateurs seulement.' },
      validate: (value: string | null | undefined, { siblingData }: { siblingData: unknown }) => {
        const hidden: unknown =
          typeof siblingData === 'object' && siblingData !== null
            ? Reflect.get(siblingData, 'hidden')
            : false
        return hidden === true && !value?.trim()
          ? 'Une raison est obligatoire pour masquer un avis.'
          : true
      },
    },
  ] satisfies Field[],
}
