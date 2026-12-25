import { createHmac, randomInt, timingSafeEqual } from 'node:crypto'
import {
  APIError,
  Forbidden,
  type Endpoint,
  type FieldAccess,
  type GlobalBeforeChangeHook,
  type GlobalConfig,
  type Payload,
  type PayloadRequest,
} from 'payload'
import { adminOnly, isVerifiedAdmin } from '@/core/payload/access'
import { requestIP } from '@/core/admin/password-links'
import {
  REAL_MONEY_REFUSAL,
  REVIEW_ACCOUNT,
  isReviewAddress,
  normalizeEmail,
  reviewCodeExpiry,
  type ReviewAccountSettings,
} from './application/review-account'

export const REVIEW_ACCOUNT_SLUG = 'review-account'

/** A 6-digit code drawn by the server, leading zeros kept. Never chosen by hand. */
export function drawReviewCode(draw: (max: number) => number = randomInt): string {
  const max = 10 ** REVIEW_ACCOUNT.codeLength
  return String(draw(max)).padStart(REVIEW_ACCOUNT.codeLength, '0')
}

/**
 * The HMAC of a code, bound to its address: the same code typed for another address does not
 * match. The key is the site's auth secret; reading the database gives nothing to type.
 */
export function reviewCodeDigest(secret: string, email: string, code: string): string {
  return createHmac('sha256', secret)
    .update(`review-account:${normalizeEmail(email)}:${code}`)
    .digest('hex')
}

/** Whether a typed code matches the kept HMAC, compared in constant time. */
export function reviewCodeMatches(secret: string) {
  return (digest: string, email: string, code: string): boolean => {
    const expected = Buffer.from(digest, 'utf8')
    const given = Buffer.from(reviewCodeDigest(secret, email, code), 'utf8')
    return expected.length === given.length && timingSafeEqual(expected, given)
  }
}

/** What the global needs from the module: the HMAC key, real payments, the account's sessions. */
export interface ReviewAccountDependencies {
  /** The key of the code's HMAC (the auth secret). */
  secret(): string
  /** Whether the site takes real money now: no code is drawn then. */
  realMoney(payload: Payload): boolean
  /** Closes every session of the account of this address, if it exists. */
  closeSessions(email: string): Promise<void>
}

/**
 * The global's reads and writes, typed by this file rather than by payload-types.ts: a site with
 * `accounts.reviewAccount` off has no `review-account` global in its generated types, and this file
 * must still compile there (bug seen by a site going up to prochaine, 25 December 2026).
 */
interface ReviewAccountStore {
  findGlobal(args: {
    slug: string
    depth: number
    overrideAccess: boolean
    showHiddenFields: boolean
  }): Promise<unknown>
  updateGlobal(args: {
    slug: string
    data: Record<string, unknown>
    overrideAccess: boolean
    context: Record<string, unknown>
  }): Promise<unknown>
}
const storeOf = (payload: Payload) => payload as unknown as ReviewAccountStore

/** The settings as stored, read by the server only (the digest is closed to every API). */
export async function readReviewAccount(payload: Payload): Promise<ReviewAccountSettings> {
  return (await storeOf(payload).findGlobal({
    slug: REVIEW_ACCOUNT_SLUG,
    depth: 0,
    overrideAccess: true,
    showHiddenFields: true,
  })) as ReviewAccountSettings
}

const never: FieldAccess = () => false
const noStore = { 'Cache-Control': 'no-store' }

async function verifiedAdmin(req: PayloadRequest) {
  if (!(await isVerifiedAdmin(req)) || !req.user) throw new Forbidden(req.t)
  return req.user
}

async function writeCode(
  req: PayloadRequest,
  data: { codeDigest: string | null; expiresAt: string | null; codeIssuedAt: string | null },
) {
  await storeOf(req.payload).updateGlobal({
    slug: REVIEW_ACCOUNT_SLUG,
    data,
    overrideAccess: true,
    context: { reviewAccountCode: true },
  })
}

/**
 * Draws a new code for the review address (body `{ days }`, 1 to 30): the code goes back to this
 * administrator once, only its HMAC is kept. Never logged; the log says who drew one, until when.
 */
const drawCodeEndpoint = (deps: ReviewAccountDependencies): Endpoint => ({
  path: '/code',
  method: 'post',
  handler: async (req) => {
    const actor = await verifiedAdmin(req)
    if (deps.realMoney(req.payload)) throw new APIError(REAL_MONEY_REFUSAL, 409)
    const settings = await readReviewAccount(req.payload)
    if (!settings.email)
      throw new APIError('Saisir l’adresse de démonstration, puis « Sauvegarder ».', 400)
    const body: unknown = req.json
      ? await req.json().then(
          (value: unknown) => value,
          () => null,
        )
      : null
    const days: unknown =
      typeof body === 'object' && body !== null ? Reflect.get(body, 'days') : undefined
    const now = new Date()
    const expiresAt = reviewCodeExpiry(days ?? REVIEW_ACCOUNT.defaultDays, now)
    if (typeof expiresAt === 'string') throw new APIError(expiresAt, 400)
    const code = drawReviewCode()
    await writeCode(req, {
      codeDigest: reviewCodeDigest(deps.secret(), settings.email, code),
      expiresAt: expiresAt.toISOString(),
      codeIssuedAt: now.toISOString(),
    })
    req.payload.logger.warn(
      { by: actor.id, ip: requestIP(req), expiresAt: expiresAt.toISOString() },
      'Code du compte de démonstration tiré.',
    )
    return Response.json({ code, expiresAt: expiresAt.toISOString() }, { headers: noStore })
  },
})

/** Revokes the code and closes the review account's sessions. */
const revokeEndpoint = (deps: ReviewAccountDependencies): Endpoint => ({
  path: '/revoke',
  method: 'post',
  handler: async (req) => {
    const actor = await verifiedAdmin(req)
    const settings = await readReviewAccount(req.payload)
    await writeCode(req, { codeDigest: null, expiresAt: null, codeIssuedAt: null })
    if (settings.email) await deps.closeSessions(settings.email)
    req.payload.logger.warn(
      { by: actor.id, ip: requestIP(req) },
      'Code du compte de démonstration révoqué.',
    )
    return Response.json({ revoked: true }, { headers: noStore })
  },
})

/**
 * A new address drops the code (it was bound to the old one) and closes the old account's
 * sessions. An administrator's address is refused: the review account is a visitor account.
 */
const onAddressChange =
  (deps: ReviewAccountDependencies): GlobalBeforeChangeHook =>
  async ({ data, originalDoc, req, context }) => {
    const fields = data as Record<string, unknown>
    if (context['reviewAccountCode'] === true) return fields
    const next = typeof fields['email'] === 'string' ? normalizeEmail(fields['email']) : ''
    const before = originalDoc as ReviewAccountSettings | undefined
    if (next) {
      const admins = await req.payload.count({
        collection: 'users',
        where: { email: { equals: next } },
        overrideAccess: true,
      })
      if (admins.totalDocs > 0)
        throw new APIError(
          'Cette adresse est celle d’un administrateur : en choisir une autre.',
          400,
        )
    }
    const changed = !before?.email || !isReviewAddress(before, next)
    if (!changed) return { ...fields, email: next }
    if (before?.email) await deps.closeSessions(before.email)
    return { ...fields, email: next || null, codeDigest: null, expiresAt: null, codeIssuedAt: null }
  }

/** The review account's settings: one address, a code drawn by the server, an end date. */
export function reviewAccountGlobal(deps: ReviewAccountDependencies): GlobalConfig {
  return {
    slug: REVIEW_ACCOUNT_SLUG,
    label: 'Compte de démonstration',
    // Administrators only; payload-totp wraps this access with the second factor.
    access: { read: adminOnly, update: adminOnly },
    admin: {
      group: 'Comptes',
      description:
        'Pour la relecture d’une app par un store : une adresse qui se connecte avec un code fixe, sans email. Choisir une adresse que personne ne peut deviner, qui ne sert à rien d’autre, sans donnée réelle. Révoquer le code dès la relecture finie, et avant l’ouverture au public.',
    },
    endpoints: [drawCodeEndpoint(deps), revokeEndpoint(deps)],
    hooks: { beforeChange: [onAddressChange(deps)] },
    fields: [
      {
        name: 'email',
        label: 'Adresse de démonstration',
        type: 'email',
        admin: {
          description:
            'Aucun email n’y est envoyé : le code de connexion est celui tiré ci-dessous. Changer l’adresse annule le code.',
        },
      },
      {
        name: 'codeDigest',
        type: 'text',
        hidden: true,
        access: { read: never, create: never, update: never },
      },
      {
        name: 'expiresAt',
        label: 'Code valable jusqu’au',
        type: 'date',
        admin: { readOnly: true, date: { pickerAppearance: 'dayAndTime' } },
        access: { create: never, update: never },
      },
      {
        name: 'codeIssuedAt',
        label: 'Code tiré le',
        type: 'date',
        admin: { readOnly: true, date: { pickerAppearance: 'dayAndTime' } },
        access: { create: never, update: never },
      },
      {
        name: 'codeActions',
        type: 'ui',
        admin: {
          components: {
            Field: '/modules/accounts/admin/ReviewAccountCode#ReviewAccountCode',
          },
        },
      },
    ],
  }
}
