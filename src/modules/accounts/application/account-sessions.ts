/**
 * The sessions of an account, ended: Better Auth keeps every session row after it expires. The
 * hourly sweep erases those expired for more than `SESSION_RETENTION_DAYS` (auth.ts); before, each
 * module that needs an account's last sign-in (for example to judge how long a person has been
 * away) is told the latest of the sessions that go, by account, and keeps it on its own side.
 */

/** An account's last sign-in among the sessions that go: the latest of their last uses. */
export interface EndedSessions {
  authUserId: string
  at: Date
}

export interface AccountSessionsExtension {
  /**
   * Runs before the expired sessions are erased, with the last use of those of each account. A
   * failure keeps the sessions (the sweep tries again next hour). Idempotent: keeps the latest.
   */
  sessionsEnding(ended: readonly EndedSessions[]): Promise<void>
}

export function isAccountSessionsExtension(
  value: unknown,
): value is { sessions: AccountSessionsExtension } {
  if (typeof value !== 'object' || value === null) return false
  const sessions: unknown = Reflect.get(value, 'sessions')
  return (
    typeof sessions === 'object' &&
    sessions !== null &&
    typeof Reflect.get(sessions, 'sessionsEnding') === 'function'
  )
}

/** The latest use of the sessions of each account (their last update, else their creation). */
export function lastUseByAccount(
  rows: readonly {
    userId: string
    updatedAt?: Date | string | null
    createdAt?: Date | string | null
  }[],
): EndedSessions[] {
  const latest = new Map<string, Date>()
  for (const row of rows) {
    const value = row.updatedAt ?? row.createdAt
    if (!value) continue
    const at = value instanceof Date ? value : new Date(value)
    if (Number.isNaN(at.getTime())) continue
    const known = latest.get(row.userId)
    if (!known || at > known) latest.set(row.userId, at)
  }
  return [...latest].map(([authUserId, at]) => ({ authUserId, at }))
}
