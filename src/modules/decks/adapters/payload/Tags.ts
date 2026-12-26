import { APIError, type CollectionBeforeChangeHook, type CollectionConfig } from 'payload'
import { isAdmin } from '@/core/payload/access'
import { tags } from '../../composition'
import { DecksError } from '../../domain/errors'
import { tagSlug } from '../../domain/tags'
import { never } from './access'

/** What the administration says when a tag edit is refused (the admin is in French only). */
const tagAdminMessages = {
  slug: 'Identifiant invalide : lettres minuscules, chiffres et tirets simples, de 2 à 40 caractères.',
  slugFixed: 'L’identifiant d’une étiquette ne change pas : il fait partie des adresses du site.',
  mergeFinal: 'Une fusion est définitive : elle ne peut être ni annulée ni changée.',
  mergeRefused:
    'Fusion impossible : choisissez une autre étiquette, ni elle-même, ni bannie, ni déjà fusionnée.',
  mergeOnCreate: 'Créez l’étiquette d’abord, puis fusionnez-la.',
} as const

const idOf = (value: unknown): number | null => {
  const id: unknown = typeof value === 'object' && value !== null ? Reflect.get(value, 'id') : value
  return typeof id === 'number'
    ? id
    : typeof id === 'string' && /^\d+$/.test(id)
      ? Number(id)
      : null
}

/**
 * The administration's edits go through the tags use cases, in the request's transaction: setting
 * « Fusionnée dans » merges the tag (its address redirects; its decks, proposals and blocks move to
 * the target in the background), setting « Bannie le » bans this very tag (it leaves every deck in
 * the background; banning a merged tag leaves its target alone). A merge is final; a slug is
 * written as the site writes them and never renamed. Clearing « Bannie le » lets the word be used
 * again (the decks do not get it back).
 */
const moderation: CollectionBeforeChangeHook = async ({ data, originalDoc, operation, req }) => {
  if (operation === 'create') {
    const slug = tagSlug(typeof data['slug'] === 'string' ? data['slug'] : '')
    if (!slug.ok || slug.value !== data['slug']) throw new APIError(tagAdminMessages.slug, 400)
    if (idOf(data['mergedInto']) !== null) throw new APIError(tagAdminMessages.mergeOnCreate, 400)
    return data
  }
  const original: unknown = Object(originalDoc)
  const slug: unknown = Reflect.get(Object(original), 'slug')
  if (typeof slug !== 'string') return data
  if (data['slug'] !== undefined && data['slug'] !== slug)
    throw new APIError(tagAdminMessages.slugFixed, 400)
  // The collection's access already let only administrators (or trusted server code) this far.
  const moderator = isAdmin(req) || !req.user
  const api = tags(req.payload, req)
  const wasMerged = idOf(Reflect.get(Object(original), 'mergedInto'))
  if (data['mergedInto'] !== undefined && idOf(data['mergedInto']) !== wasMerged) {
    const target = idOf(data['mergedInto'])
    if (wasMerged !== null || target === null) throw new APIError(tagAdminMessages.mergeFinal, 400)
    const into = await req.payload.findByID({
      collection: 'tags',
      id: target,
      depth: 0,
      overrideAccess: true,
      req,
    })
    try {
      await api.merge(moderator, slug, into.slug)
    } catch (error) {
      if (error instanceof DecksError) throw new APIError(tagAdminMessages.mergeRefused, 400)
      throw error
    }
  }
  const wasBanned = Boolean(Reflect.get(Object(original), 'bannedAt'))
  if (data['bannedAt'] && !wasBanned) await api.ban(moderator, slug)
  return data
}

/**
 * A word that describes decks (« anatomie », « droit »). Read by administrators only (the site
 * reads tags through the use cases: banned words and words only proposed stay private); the
 * administrator manages the list (merge a duplicate into another tag, ban a word: both through the tags use
 * cases, see `moderation`); the tags of a deck are written by the tags use cases. A merged tag
 * stays, pointing to the one that replaces it, so the old links keep working.
 */
export const Tags: CollectionConfig = {
  slug: 'tags',
  labels: { singular: 'Étiquette', plural: 'Étiquettes' },
  admin: {
    group: 'Decks',
    useAsTitle: 'label',
    defaultColumns: ['label', 'slug', 'mergedInto', 'bannedAt'],
    description:
      'Fusionner une étiquette dans une autre y range tous ses decks (son adresse redirige) ; la bannir la retire de tous les decks. Une fusion est définitive.',
  },
  access: {
    read: ({ req }) => isAdmin(req),
    create: ({ req }) => isAdmin(req),
    update: ({ req }) => isAdmin(req),
    // Never deleted: the foreign keys would drop its rows behind the use cases' back (and turn its
    // merged aliases back into live tags). Ban it or merge it instead.
    delete: never,
  },
  hooks: { beforeChange: [moderation] },
  fields: [
    {
      name: 'slug',
      label: 'Identifiant',
      type: 'text',
      required: true,
      unique: true,
      admin: {
        description:
          'Lettres minuscules, chiffres et tirets : « jlpt-n5 ». Ne change plus ensuite.',
      },
    },
    { name: 'label', label: 'Libellé', type: 'text', required: true },
    {
      name: 'mergedInto',
      label: 'Fusionnée dans',
      type: 'relationship',
      relationTo: 'tags',
      admin: { description: 'Les decks de cette étiquette sont rangés sous celle-ci.' },
    },
    {
      name: 'bannedAt',
      label: 'Bannie le',
      type: 'date',
      admin: { description: 'Une étiquette bannie ne peut plus être proposée ni ajoutée.' },
    },
  ],
}
