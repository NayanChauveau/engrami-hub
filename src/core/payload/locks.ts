import type { CollectionConfig, PayloadRequest } from 'payload'

/** An administrator whose session passed the second factor, as the access rules know one. */
const ADMIN_REQUEST = {
  req: {
    user: { id: 0, collection: 'users', role: 'admin', _strategy: 'totp', hasTotp: true },
    context: {},
  } as unknown as PayloadRequest,
}

/** Says `false` to an administrator right away: no where clause, no promise, no error. */
function refusesAdmin(rule: unknown): boolean {
  if (typeof rule !== 'function') return false
  try {
    const answer = (rule as (args: typeof ADMIN_REQUEST) => unknown)(ADMIN_REQUEST)
    // A promise asks Payload itself: the administration may write. Its failure stays silent.
    if (answer instanceof Promise) answer.catch(() => undefined)
    return answer === false
  } catch {
    return false
  }
}

function hiddenFromAdmin(hidden: unknown): boolean {
  if (hidden === true) return true
  if (typeof hidden !== 'function') return false
  try {
    return (
      (hidden as (args: { user: unknown }) => unknown)({ user: ADMIN_REQUEST.req.user }) === true
    )
  } catch {
    return false
  }
}

/**
 * Payload's lock of a document being edited, kept only where two administrators can edit it: a
 * collection hidden from the administration, or one that only code writes (create and update say
 * `false` to an administrator), has none. Payload's lock query names every lockable collection,
 * and PostgreSQL refuses it beyond 100. A collection that sets `lockDocuments` keeps its choice.
 * `hiddenOnly` skips the access rules: once payload-totp has wrapped them, they need a real request.
 */
export function withoutNeedlessLock(
  collection: CollectionConfig,
  { hiddenOnly = false }: { hiddenOnly?: boolean } = {},
): CollectionConfig {
  if (collection.lockDocuments !== undefined) return collection
  const codeOnly =
    !hiddenOnly &&
    refusesAdmin(collection.access?.create) &&
    refusesAdmin(collection.access?.update)
  if (!codeOnly && !hiddenFromAdmin(collection.admin?.hidden)) return collection
  return { ...collection, lockDocuments: false }
}
