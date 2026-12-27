import { fail, ok, type Result } from './result'

/** A media file by content: its SHA-256 (64 lowercase hex) and its size in bytes. */
export interface MediaRef {
  sha256: string
  size: number
}

/**
 * One error shown line by line by the Engrami Action. Same shape as `PublishIssue` of the
 * application layer, which the domain cannot import.
 */
export interface MediaIssue {
  where: string
  message: string
}

/** The largest media file of an edition (10 MiB). */
export const MAX_MEDIA_FILE_BYTES = 10_485_760

/** The most hashes one "which media are missing" query may carry. */
export const MAX_MISSING_QUERY = 50_000

/** How long a file received ahead of its edition is kept without being referenced (7 days). */
export const HOLDING_TTL_MS = 7 * 86_400_000

const SHA256 = /^[0-9a-f]{64}$/

export function isSha256(s: string): boolean {
  return SHA256.test(s)
}

/**
 * A file name under `media/`: not empty, at most 255 bytes of UTF-8, no `/`, `\`, NUL, and
 * neither `.` nor `..`.
 */
export function isMediaFilename(s: string): boolean {
  if (s === '' || s === '.' || s === '..') return false
  if (s.includes('/') || s.includes('\\') || s.includes('\u0000')) return false
  return new TextEncoder().encode(s).length <= 255
}

/** The body of a "which of these files are missing" query, deduplicated by hash. */
export function parseMissingQuery(body: unknown): Result<MediaRef[], MediaIssue[]> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return fail([{ where: 'body', message: 'The body must be a JSON object.' }])
  }
  const media: unknown = Reflect.get(body, 'media')
  if (!Array.isArray(media)) {
    return fail([{ where: 'media', message: '`media` must be a list.' }])
  }
  if (media.length > MAX_MISSING_QUERY) {
    return fail([
      { where: 'media', message: `At most ${MAX_MISSING_QUERY} files can be asked about at once.` },
    ])
  }
  const seen = new Set<string>()
  const refs: MediaRef[] = []
  const issues: MediaIssue[] = []
  media.forEach((entry: unknown, index) => {
    const where = `media[${index}]`
    const sha256: unknown =
      typeof entry === 'object' && entry !== null ? Reflect.get(entry, 'sha256') : undefined
    const size: unknown =
      typeof entry === 'object' && entry !== null ? Reflect.get(entry, 'size') : undefined
    if (typeof sha256 !== 'string' || !isSha256(sha256)) {
      issues.push({ where, message: '`sha256` must be 64 lowercase hexadecimal characters.' })
      return
    }
    if (
      typeof size !== 'number' ||
      !Number.isInteger(size) ||
      size < 0 ||
      size > MAX_MEDIA_FILE_BYTES
    ) {
      issues.push({
        where,
        message: `\`size\` must be a whole number of bytes from 0 to ${MAX_MEDIA_FILE_BYTES}.`,
      })
      return
    }
    if (seen.has(sha256)) return
    seen.add(sha256)
    refs.push({ sha256, size })
  })
  return issues.length > 0 ? fail(issues) : ok(refs)
}
