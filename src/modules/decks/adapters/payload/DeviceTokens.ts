import type { CollectionConfig } from 'payload'
import { isAdmin } from '@/core/payload/access'
import { never } from './access'
import { cleanDeviceName } from '../../domain/device'

export const DeviceTokens: CollectionConfig = {
  slug: 'device-tokens',
  admin: { group: 'Anki' },
  access: { read: ({ req }) => isAdmin(req), create: never, update: never, delete: never },
  fields: [
    { name: 'customer', type: 'relationship', relationTo: 'customers', index: true },
    { name: 'tokenHash', type: 'text', required: true, unique: true, access: { read: never } },
    {
      name: 'name',
      type: 'text',
      required: true,
      validate: (value: unknown) => cleanDeviceName(value) !== null || 'Invalid device name',
    },
    { name: 'lastUsedAt', type: 'date' },
    { name: 'revokedAt', type: 'date', index: true },
  ],
}
