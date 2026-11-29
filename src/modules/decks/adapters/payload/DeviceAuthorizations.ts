import type { CollectionConfig } from 'payload'
import { isAdmin } from '@/core/payload/access'
import { never } from './access'
import { cleanDeviceName } from '../../domain/device'

export const DeviceAuthorizations: CollectionConfig = {
  slug: 'device-authorizations',
  admin: { group: 'Anki' },
  access: { read: ({ req }) => isAdmin(req), create: never, update: never, delete: never },
  fields: [
    { name: 'customer', type: 'relationship', relationTo: 'customers', index: true },
    { name: 'deviceCodeHash', type: 'text', required: true, unique: true, access: { read: never } },
    { name: 'userCode', type: 'text', required: true, unique: true },
    {
      name: 'deviceName',
      type: 'text',
      required: true,
      validate: (value: unknown) => cleanDeviceName(value) !== null || 'Invalid device name',
    },
    { name: 'expiresAt', type: 'date', required: true, index: true },
    {
      name: 'status',
      type: 'select',
      required: true,
      options: ['pending', 'approved', 'denied', 'consumed'],
    },
    { name: 'lastPolledAt', type: 'date' },
  ],
}
