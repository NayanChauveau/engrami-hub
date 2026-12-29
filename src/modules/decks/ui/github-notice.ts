/** What the address's `?github=` says about the round trip to GitHub (set by the callback route). */
export const GITHUB_NOTICES = [
  'linked',
  'pick',
  'error-state',
  'error-denied',
  'error-no_admin_repository',
  'error-unavailable',
] as const
export type GithubNotice = (typeof GITHUB_NOTICES)[number]

/** The notice an address names; anything else (a hand-written address) shows nothing. */
export const githubNoticeOf = (value: unknown): GithubNotice | null =>
  GITHUB_NOTICES.find((notice) => notice === value) ?? null
