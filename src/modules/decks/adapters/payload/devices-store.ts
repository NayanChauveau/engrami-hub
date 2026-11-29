import { sql } from '@payloadcms/db-postgres'
import { ValidationError, type Payload, type PayloadRequest, type Where } from 'payload'
import type {
  DeviceAuthorizationRecord,
  DeviceTokenRecord,
  DevicesStore,
} from '../../application/devices'

export function payloadDevicesStore(payload: Payload, req?: Partial<PayloadRequest>): DevicesStore {
  const system = { overrideAccess: true, depth: 0, ...(req ? { req } : {}) } as const
  const database = async () => {
    const id = req?.transactionID === undefined ? undefined : await req.transactionID
    const session: unknown =
      id === undefined ? undefined : Reflect.get(Object(payload.db.sessions), id)
    return (
      (Reflect.get(Object(session), 'db') as typeof payload.db.drizzle | undefined) ??
      payload.db.drizzle
    )
  }
  const findAuthorization = async (where: Where): Promise<DeviceAuthorizationRecord | null> => {
    const row = (
      await payload.find({
        collection: 'device-authorizations',
        where,
        limit: 1,
        pagination: false,
        ...system,
      })
    ).docs[0]
    return row
      ? {
          id: row.id,
          deviceCodeHash: row.deviceCodeHash,
          userCode: row.userCode,
          deviceName: row.deviceName,
          customerId: typeof row.customer === 'number' ? row.customer : null,
          status: row.status,
          createdAt: new Date(row.createdAt),
          expiresAt: new Date(row.expiresAt),
          lastPolledAt: row.lastPolledAt ? new Date(row.lastPolledAt) : null,
        }
      : null
  }
  const tokenRecord = (row: {
    id: number
    tokenHash: string
    customer?: unknown
    name: string
    createdAt: string
    lastUsedAt?: string | null
    revokedAt?: string | null
  }): DeviceTokenRecord => ({
    id: row.id,
    tokenHash: row.tokenHash,
    customerId: typeof row.customer === 'number' ? row.customer : null,
    name: row.name,
    createdAt: new Date(row.createdAt),
    lastUsedAt: row.lastUsedAt ? new Date(row.lastUsedAt) : null,
    revokedAt: row.revokedAt ? new Date(row.revokedAt) : null,
  })
  return {
    async createAuthorization(value) {
      await payload.delete({
        collection: 'device-authorizations',
        where: {
          createdAt: {
            less_than: new Date(value.createdAt.getTime() - 24 * 3600_000).toISOString(),
          },
        },
        ...system,
      })
      try {
        const row = await payload.create({
          collection: 'device-authorizations',
          data: {
            ...value,
            createdAt: value.createdAt.toISOString(),
            expiresAt: value.expiresAt.toISOString(),
            customer: value.customerId,
            lastPolledAt: value.lastPolledAt?.toISOString() ?? null,
          },
          ...system,
        })
        return { ...value, id: row.id }
      } catch (error) {
        if (
          error instanceof ValidationError &&
          (await findAuthorization({ userCode: { equals: value.userCode } }))
        )
          return null
        throw error
      }
    },
    findAuthorizationByDeviceCodeHash: (hash) =>
      findAuthorization({ deviceCodeHash: { equals: hash } }),
    findAuthorizationByUserCode: (code) => findAuthorization({ userCode: { equals: code } }),
    async updateAuthorization(id, status, patch) {
      const changes = []
      if (patch.status !== undefined) changes.push(sql`status = ${patch.status}`)
      if (patch.customerId !== undefined) changes.push(sql`customer_id = ${patch.customerId}`)
      if (patch.lastPolledAt !== undefined)
        changes.push(sql`last_polled_at = ${patch.lastPolledAt?.toISOString() ?? null}`)
      const result = await (
        await database()
      ).execute(
        sql`UPDATE device_authorizations SET ${sql.join(changes, sql`, `)}, updated_at = now() WHERE id = ${id} AND status = ${status} RETURNING id`,
      )
      return result.rows.length === 1
    },
    async createToken(value) {
      return tokenRecord(
        await payload.create({
          collection: 'device-tokens',
          data: {
            tokenHash: value.tokenHash,
            customer: value.customerId,
            name: value.name,
            createdAt: value.createdAt.toISOString(),
            lastUsedAt: value.lastUsedAt?.toISOString() ?? null,
            revokedAt: value.revokedAt?.toISOString() ?? null,
          },
          ...system,
        }),
      )
    },
    async findTokenByHash(hash) {
      const row = (
        await payload.find({
          collection: 'device-tokens',
          where: { tokenHash: { equals: hash } },
          limit: 1,
          pagination: false,
          ...system,
        })
      ).docs[0]
      return row ? tokenRecord(row) : null
    },
    async touchToken(id, at) {
      await (
        await database()
      ).execute(
        sql`UPDATE device_tokens SET last_used_at = ${at.toISOString()}, updated_at = now() WHERE id = ${id} AND revoked_at IS NULL AND (last_used_at IS NULL OR last_used_at <= ${new Date(at.getTime() - 60_000).toISOString()})`,
      )
    },
    async revokeToken(id, at) {
      await payload.update({
        collection: 'device-tokens',
        id,
        data: { revokedAt: at.toISOString() },
        ...system,
      })
    },
    async listTokens(customerId) {
      return (
        await payload.find({
          collection: 'device-tokens',
          where: { and: [{ customer: { equals: customerId } }, { revokedAt: { exists: false } }] },
          sort: '-createdAt',
          pagination: false,
          ...system,
        })
      ).docs.map(tokenRecord)
    },
    async revokeAllTokens(customerId, at) {
      await (
        await database()
      ).execute(
        sql`UPDATE device_tokens SET revoked_at = ${at.toISOString()}, updated_at = now() WHERE customer_id = ${customerId} AND revoked_at IS NULL`,
      )
    },
  }
}
