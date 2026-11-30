import {
  cleanDeviceName,
  DEVICE_AUTH_INTERVAL_SECONDS,
  DEVICE_AUTH_TTL_SECONDS,
  formatUserCode,
  isDeviceToken,
  newDeviceCode,
  newDeviceToken,
  newUserCode,
  parseUserCode,
} from '../domain/device'
import type { TokenHasher } from '../domain/token'

export interface DeviceAuthorizationRecord {
  id: number
  deviceCodeHash: string
  userCode: string
  deviceName: string
  createdAt: Date
  expiresAt: Date
  status: 'pending' | 'approved' | 'denied' | 'consumed'
  customerId: number | null
  lastPolledAt: Date | null
}
export interface DeviceTokenRecord {
  id: number
  tokenHash: string
  customerId: number | null
  name: string
  createdAt: Date
  lastUsedAt: Date | null
  revokedAt: Date | null
}
export interface DevicesStore {
  createAuthorization(
    value: Omit<DeviceAuthorizationRecord, 'id'>,
  ): Promise<DeviceAuthorizationRecord | null>
  findAuthorizationByDeviceCodeHash(hash: string): Promise<DeviceAuthorizationRecord | null>
  findAuthorizationByUserCode(code: string): Promise<DeviceAuthorizationRecord | null>
  updateAuthorization(
    id: number,
    status: DeviceAuthorizationRecord['status'],
    patch: Partial<Pick<DeviceAuthorizationRecord, 'status' | 'customerId' | 'lastPolledAt'>>,
  ): Promise<boolean>
  createToken(value: Omit<DeviceTokenRecord, 'id'>): Promise<DeviceTokenRecord>
  findTokenByHash(hash: string): Promise<DeviceTokenRecord | null>
  touchToken(id: number, at: Date): Promise<void>
  revokeToken(id: number, at: Date): Promise<void>
  listTokens(customerId: number): Promise<DeviceTokenRecord[]>
  revokeAllTokens(customerId: number, at: Date): Promise<void>
}
export type DevicePollResult =
  | { status: 'pending' | 'slow_down' | 'denied' | 'expired' }
  | { status: 'token'; token: string; name: string }
export function deviceUseCases(deps: {
  store: DevicesStore
  now: () => Date
  random: (n: number) => Uint8Array
  hash: TokenHasher
  displayName: (customerId: number) => Promise<string>
}) {
  const { store, now, random, hash, displayName } = deps
  const findCode = (input: string) => {
    const code = parseUserCode(input)
    return code ? store.findAuthorizationByUserCode(code) : Promise.resolve(null)
  }
  const decide = async (
    input: { userCode: string; customerId: number },
    status: 'approved' | 'denied',
  ) => {
    const record = await findCode(input.userCode)
    if (!record) return 'unknown' as const
    if (now().getTime() >= record.expiresAt.getTime()) return 'expired' as const
    if (record.status !== 'pending') return 'used' as const
    return (await store.updateAuthorization(record.id, 'pending', {
      status,
      customerId: input.customerId,
    }))
      ? status
      : ('used' as const)
  }
  const validToken = async (token: string) => {
    if (!isDeviceToken(token)) return null
    const record = await store.findTokenByHash(hash(token))
    return record && !record.revokedAt && record.customerId !== null ? record : null
  }
  return {
    async startDeviceAuthorization(input: { deviceName: string }) {
      const deviceName = cleanDeviceName(input.deviceName)
      if (!deviceName) throw new Error('invalid_request')
      for (let attempt = 0; attempt < 5; attempt++) {
        const userCode = newUserCode(random)
        const device = newDeviceCode(random, hash)
        const at = now()
        const created = await store.createAuthorization({
          deviceCodeHash: device.hash,
          userCode,
          deviceName,
          createdAt: at,
          expiresAt: new Date(at.getTime() + DEVICE_AUTH_TTL_SECONDS * 1000),
          status: 'pending',
          customerId: null,
          lastPolledAt: null,
        })
        if (created)
          return {
            deviceCode: device.code,
            userCode: formatUserCode(userCode),
            expiresIn: DEVICE_AUTH_TTL_SECONDS,
            interval: DEVICE_AUTH_INTERVAL_SECONDS,
          }
      }
      throw new Error('Unable to allocate device authorization')
    },
    async findPendingByUserCode(input: string) {
      const record = await findCode(input)
      return record?.status === 'pending' && record.expiresAt.getTime() > now().getTime()
        ? {
            userCode: formatUserCode(record.userCode),
            deviceName: record.deviceName,
            expiresAt: record.expiresAt,
          }
        : null
    },
    approveDevice: (input: { userCode: string; customerId: number }) => decide(input, 'approved'),
    denyDevice: (input: { userCode: string; customerId: number }) => decide(input, 'denied'),
    async pollDeviceToken(input: { deviceCode: string }): Promise<DevicePollResult> {
      if (!/^[A-Za-z0-9_-]{43}$/.test(input.deviceCode)) return { status: 'expired' }
      const record = await store.findAuthorizationByDeviceCodeHash(hash(input.deviceCode))
      const at = now()
      if (!record || record.status === 'consumed' || at.getTime() >= record.expiresAt.getTime())
        return { status: 'expired' }
      await store.updateAuthorization(record.id, record.status, { lastPolledAt: at })
      if (
        record.lastPolledAt &&
        at.getTime() - record.lastPolledAt.getTime() < (DEVICE_AUTH_INTERVAL_SECONDS - 1) * 1000
      )
        return { status: 'slow_down' }
      if (record.status === 'denied') return { status: 'denied' }
      if (record.status === 'pending') return { status: 'pending' }
      if (record.customerId === null) return { status: 'expired' }
      const name = await displayName(record.customerId)
      const issued = newDeviceToken(random, hash)
      const token = await store.createToken({
        tokenHash: issued.hash,
        customerId: record.customerId,
        name: record.deviceName,
        createdAt: at,
        lastUsedAt: null,
        revokedAt: null,
      })
      if (!(await store.updateAuthorization(record.id, 'approved', { status: 'consumed' }))) {
        await store.revokeToken(token.id, at)
        return { status: 'expired' }
      }
      return { status: 'token', token: issued.token, name }
    },
    async deviceIdentity(token: string) {
      const record = await validToken(token)
      if (record?.customerId === null || !record) return null
      const at = now()
      if (!record.lastUsedAt || at.getTime() - record.lastUsedAt.getTime() >= 60_000)
        await store.touchToken(record.id, at)
      return {
        customerId: record.customerId,
        deviceId: record.id,
        name: await displayName(record.customerId),
      }
    },
    async revokeDeviceToken(token: string) {
      const record = await validToken(token)
      if (!record) return false
      await store.revokeToken(record.id, now())
      return true
    },
    async listDevices(customerId: number) {
      return (await store.listTokens(customerId)).map(({ id, name, createdAt, lastUsedAt }) => ({
        id,
        name,
        createdAt,
        lastUsedAt,
      }))
    },
    async revokeDevice(customerId: number, deviceId: number) {
      const record = (await store.listTokens(customerId)).find((t) => t.id === deviceId)
      if (!record) return false
      await store.revokeToken(record.id, now())
      return true
    },
    revokeAllDevices: (customerId: number) => store.revokeAllTokens(customerId, now()),
  }
}
