import type { CollectionAfterLoginHook, Payload, PayloadRequest } from 'payload'

/** Payload's preference key for the menu (`PREFERENCE_KEYS.NAV`): `{ groups: { [label]: { open } } }`. */
const NAV = 'nav'
/** The administrators' collection (core/payload/collections/Users.ts), whose hook this is. */
const ADMIN_COLLECTION = 'users'

interface NavPreference {
  groups?: Record<string, { open?: boolean } | undefined>
  [key: string]: unknown
}

/** The groups the site's menu shows closed (`AdminMenu.closed`, set by buildSiteConfig). */
export function closedGroupsOf(config: { custom?: Record<string, unknown> }): readonly string[] {
  const site = config.custom?.['site'] as { closedGroups?: readonly string[] } | undefined
  return site?.closedGroups ?? []
}

/**
 * The menu preference once the closed groups are set: a group the administrator already opened or
 * closed keeps their choice. Null when nothing changes.
 */
export function withClosedGroups(
  current: NavPreference | null | undefined,
  closed: readonly string[],
): NavPreference | null {
  const groups = { ...current?.groups }
  const missing = closed.filter((group) => groups[group] === undefined)
  if (missing.length === 0) return null
  for (const group of missing) groups[group] = { open: false }
  return { ...current, groups }
}

/**
 * Payload opens every menu group until the administrator closes it. At sign-in, the groups the
 * site's menu wants closed (« Technique ») are written closed into their preference, unless they
 * chose already. Never blocks a sign-in.
 */
export const closeMenuGroups: CollectionAfterLoginHook = async ({ req, user }) => {
  const closed = closedGroupsOf(req.payload.config)
  if (closed.length === 0) return
  try {
    // In the sign-in's own transaction (outside it, the write waits on the user's row until the
    // sign-in ends), on a copy of the request: Payload fills a preference's owner from the
    // request's user, which the sign-in itself does not set.
    const owner = { ...(user as Record<string, unknown>), collection: ADMIN_COLLECTION }
    await writeClosedGroups({ ...req, user: owner } as PayloadRequest, closed)
  } catch (error) {
    req.payload.logger.warn({ err: error }, 'Préférence du menu non enregistrée.')
  }
}

async function writeClosedGroups(req: PayloadRequest, closed: readonly string[]): Promise<void> {
  const { payload } = req
  const id = (req.user as { id: number | string }).id
  const { docs } = await payload.find({
    collection: 'payload-preferences',
    depth: 0,
    limit: 1,
    pagination: false,
    req,
    where: {
      and: [
        { key: { equals: NAV } },
        { 'user.relationTo': { equals: ADMIN_COLLECTION } },
        { 'user.value': { equals: id } },
      ],
    },
  })
  const existing = docs[0]
  const value = withClosedGroups(existing?.value as NavPreference | undefined, closed)
  if (!value) return
  if (existing)
    await payload.update({
      collection: 'payload-preferences',
      id: existing.id,
      data: { value },
      req,
    })
  else
    await payload.create({
      collection: 'payload-preferences',
      data: { key: NAV, value },
      req,
    } as Parameters<Payload['create']>[0])
}
