/** The review account's code: 6 digits, valid 30 days at most (14 unless chosen). No Node import: the admin reads it too. */
export const REVIEW_ACCOUNT = { codeLength: 6, maxDays: 30, defaultDays: 14 } as const
