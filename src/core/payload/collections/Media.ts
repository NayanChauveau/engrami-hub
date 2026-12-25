import path from 'node:path'
import type { CollectionConfig } from 'payload'
import { translationStatusField } from '@/core/payload/fields/translation-status'
import { adminOnly } from '@/core/payload/access'
import { ORIGINAL_MAX, RESPONSIVE_QUALITY, RESPONSIVE_SIZES } from '@/core/media/responsive'

export const Media: CollectionConfig = {
  slug: 'media',
  labels: { singular: 'Image publique', plural: 'Images publiques' },
  admin: {
    group: 'Site',
    useAsTitle: 'alt',
    defaultColumns: ['filename', 'alt', 'createdAt'],
    description: 'Uniquement les images publiques du site. Ne pas importer de photos clients.',
  },
  // A Where constraint makes Payload verify that the static file belongs to this
  // public collection; a bare `true` would also serve arbitrary nested files.
  access: {
    read: () => ({ filename: { exists: true } }),
    create: adminOnly,
    update: adminOnly,
    delete: adminOnly,
  },
  // Public read without a session: excluded from the payload-totp wrapper (writes stay wrapped).
  custom: { totp: { disableAccessWrapper: { read: true } } },
  upload: {
    // Runtime volume: do not include uploaded files in the application bundle.
    staticDir: path.resolve(
      /* turbopackIgnore: true */ process.env['MEDIA_DIR'] || 'storage/media',
    ),
    mimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
    adminThumbnail: 'thumbnail',
    // A phone photo of several MB is kept at most ORIGINAL_MAX px and re-encoded (sharp).
    resizeOptions: {
      width: ORIGINAL_MAX,
      height: ORIGINAL_MAX,
      fit: 'inside',
      withoutEnlargement: true,
    },
    // The widths the public pages offer (srcset, src/core/media/responsive.ts), in WebP.
    imageSizes: [
      { name: 'thumbnail', width: 400, height: 400, fit: 'inside', withoutEnlargement: true },
      ...RESPONSIVE_SIZES.map((size) => ({
        name: size.name,
        width: size.width,
        withoutEnlargement: true,
        formatOptions: { format: 'webp' as const, options: { quality: RESPONSIVE_QUALITY } },
      })),
    ],
  },
  fields: [
    translationStatusField('media'),
    { name: 'alt', label: 'Texte alternatif', type: 'text', required: true, localized: true },
  ],
}
