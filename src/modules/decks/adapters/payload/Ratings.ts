import type { CollectionConfig, Field } from 'payload'
import { isAdmin } from '@/core/payload/access'
import { catalogueIndex } from '../../composition'
import { never } from './access'
import { ratingsEndpoints } from './ratings-endpoints'

const locked = { update: never }

/** Rewrites the catalogue's row of the rated deck (`subject` is an id, or a document at depth). */
async function keepCatalogueCurrent(
  req: Parameters<typeof catalogueIndex>[1],
  rating: unknown,
): Promise<void> {
  const subject: unknown = Reflect.get(Object(rating), 'subject')
  const id: unknown = typeof subject === 'object' ? Reflect.get(Object(subject), 'id') : subject
  if (typeof id === 'number' && req?.payload) await catalogueIndex(req.payload, req).upsertDeck(id)
}

/** An integer from 1 to 5: a custom `validate` replaces Payload's own min and max checks. */
export const starsValidate = (value: number | null | undefined) =>
  (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5) ||
  'Un nombre entier de 1 à 5.'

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
  endpoints: ratingsEndpoints,
  hooks: {
    // Hiding through the edit form agrees with the « Masquer » endpoint: the rating's reports are
    // handled with it, in the same transaction. Showing again leaves them as they are.
    afterChange: [
      async ({ req, doc, previousDoc, operation }) => {
        const flag = (value: unknown): unknown => Reflect.get(Object(value), 'hidden')
        if (operation !== 'update' || (flag(doc) === true) === (flag(previousDoc) === true)) return
        // Hidden or shown again: the deck's average and count change (the row is written with
        // the rating, in the same transaction).
        await keepCatalogueCurrent(req, doc)
        if (flag(doc) !== true) return
        await req.payload.update({
          collection: 'rating-reports',
          where: {
            rating: { equals: Reflect.get(Object(doc), 'id') },
            handledAt: { exists: false },
          },
          data: { handledAt: new Date().toISOString() },
          req,
          overrideAccess: true,
        })
      },
    ],
    // A deleted rating leaves the deck's average and count.
    afterDelete: [({ req, doc }) => keepCatalogueCurrent(req, doc)],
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
      admin: { hidden: true },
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
      validate: starsValidate,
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
