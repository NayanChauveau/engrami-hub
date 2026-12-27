import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { link, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { Transform, type Readable, type Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import {
  cappedIssues,
  MAX_ISSUES,
  type EditionWorkspace,
  type FileMap,
  type PublishIssue,
} from '../../application/publish'
import { isEditionCode } from '../../domain/edition'
import { isMediaFilename, isSha256 } from '../../domain/media'
import { CheckerOutOfMemory, type EngramiChecker } from '../python/checker'
import { blobPath, putBlob } from './blob-store'
import { declaredEdition } from './declared-edition'
import { declaredMedia } from './declared-media'
import { EDITION_LIMITS, ExtractError, extractEdition, type ExtractLimits } from './extract'
import { drainBound } from '@/core/http/upload-route'

/** The request body as received: its stream and its declared `Content-Length`, if any. */
export interface Upload {
  body: Readable | null
  declaredLength: number | null
}

/** Most checker issues returned to the publisher; the rest are counted. */
export { MAX_ISSUES }

/**
 * Largest deck.json accepted (24 MiB): it is parsed in memory by the checker, then here, in a
 * container of 1.5 GB, and a small gzip can expand to hundreds of MB within the extraction limit.
 * A JSON built to be costly (`[[],[],…]`) takes about 15 times its size once parsed: measured at
 * 24 MiB, about 680 MiB in the checker and 850 MiB in Node, so one over 16 MiB runs alone, on both
 * publish slots (`EXCLUSIVE_DECK_JSON_BYTES`).
 */
export const MAX_DECK_JSON_BYTES = 25_165_824

/**
 * Time allowed to receive the whole body (120 s): a slow upload holds a publish slot, so a
 * trickling one is cut off (408) instead of keeping the slot for good.
 */
export const UPLOAD_DEADLINE_MS = 120_000

class TooLarge extends Error {}

/** The client stopped sending the body (closed or reset the connection): nobody reads an answer. */
/**
 * How much of a body over the limit is still read, and thrown away, before the 413: the client then
 * reads the answer instead of a connection closed while it writes. The kit's bound (drainBound of
 * src/core/http/upload-route.ts, STARTER.md); past it the body is cut.
 */
export const discardBound = drainBound

export class UploadAborted extends Error {
  /** The error code of the abort (no message: it could hold a path). */
  readonly code: string
  constructor(cause: unknown) {
    super('Upload aborted by the client', { cause })
    this.name = 'UploadAborted'
    this.code = abortCode(cause) ?? 'unknown'
  }
}

const quoted = (name: string) => JSON.stringify(name.length > 120 ? `${name.slice(0, 120)}…` : name)

/**
 * The code of an error that means the client went away (connection closed or reset, request
 * aborted), or `null`. Disk errors (ENOSPC, EACCES, EEXIST…) are not aborts, even though the
 * pipeline then destroys the request body with them.
 */
const ABORT_CODES = new Set([
  'ERR_STREAM_PREMATURE_CLOSE',
  'ECONNRESET',
  'ECONNABORTED',
  'ABORT_ERR',
])
function abortCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null
  const code: unknown = Reflect.get(error, 'code')
  if (typeof code === 'string' && ABORT_CODES.has(code)) return code
  if (Reflect.get(error, 'name') === 'AbortError') return 'AbortError'
  return null
}

/**
 * Copies a request body into `archive`, under `root` (created): more than `maxUploadBytes` is
 * `too_large` (the rest read and dropped up to the discard bound, then cut), a body not received
 * within the deadline is `too_slow`. The client going away is an `UploadAborted`; any other
 * failure (the disk) is thrown as it is. Shared by the editions and the media chunks.
 */
export async function receiveUpload(options: {
  upload: Upload
  maxUploadBytes: number
  root: string
  archive: string
  sink: (path: string) => Writable
  uploadDeadlineMs?: number | undefined
}): Promise<'ok' | 'too_large' | 'too_slow'> {
  const { upload, root, archive, sink } = options
  const bound = discardBound(options.maxUploadBytes)
  if (upload.declaredLength !== null && upload.declaredLength > bound) {
    upload.body?.destroy()
    return 'too_large'
  }
  await mkdir(root, { recursive: true, mode: 0o700 })
  if (!upload.body) {
    // No body: an empty archive, refused by the extraction.
    await writeFile(archive, '', { flag: 'wx', mode: 0o600 })
    return 'ok'
  }
  // Over the limit, the rest is read and dropped (nothing more is written) up to the bound;
  // past the bound the pipeline fails, which cuts the body.
  let received = 0
  const meter = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      received += chunk.length
      if (received > bound) done(new TooLarge())
      else if (received > options.maxUploadBytes) done()
      else done(null, chunk)
    },
  })
  // The deadline aborts the pipeline, which destroys the body and the partial file.
  const deadline = new AbortController()
  const timer = setTimeout(() => {
    deadline.abort()
  }, options.uploadDeadlineMs ?? UPLOAD_DEADLINE_MS)
  try {
    await pipeline(upload.body, meter, sink(archive), { signal: deadline.signal })
  } catch (error) {
    if (deadline.signal.aborted) return 'too_slow'
    if (error instanceof TooLarge) return 'too_large'
    // Only the client going away is an abort; anything else (the disk) is a server error.
    if (abortCode(error) !== null) throw new UploadAborted(error)
    throw error
  } finally {
    clearTimeout(timer)
  }
  return received > options.maxUploadBytes ? 'too_large' : 'ok'
}

/** The default sink of an upload: a new file, readable by the server only. */
export const uploadSink = (path: string): Writable =>
  createWriteStream(path, { flags: 'wx', mode: 0o600 })

export async function sha256File(path: string): Promise<{ sha256: string; size: number }> {
  const hash = createHash('sha256')
  let size = 0
  for await (const chunk of createReadStream(path)) {
    const bytes = chunk as Buffer
    hash.update(bytes)
    size += bytes.length
  }
  return { sha256: hash.digest('hex'), size }
}

const notUploaded = (filename: string): PublishIssue => ({
  where: `media/${filename}`,
  message: `media/${filename} is not in the archive, and you have not uploaded it to the hub. Upload it first, or include it in the archive.`,
})
const moreToUpload = (count: number): PublishIssue => ({
  where: 'media',
  message: `…and ${count} more files to upload first.`,
})

/**
 * One publish upload in `dataDir/tmp/publish-<uuid>`: the received archive, the unpacked edition
 * under `dist/<edition>/` (the layout `engrami check` reads), removed by `dispose`. The workspace
 * is under `dataDir`, on the filesystem of the blobs: a light edition's media are hard links to
 * them (`materialize`), never copies.
 */
export function editionWorkspace(options: {
  dataDir: string
  maxUploadBytes: number
  upload: Upload
  checker: EngramiChecker
  limits?: ExtractLimits
  maxDeckJsonBytes?: number
  /** Time allowed to receive the whole body, `UPLOAD_DEADLINE_MS` by default. */
  uploadDeadlineMs?: number
  /** Where the received body is written (tests inject a failing one). */
  sink?: (path: string) => Writable
}): EditionWorkspace {
  const sink = options.sink ?? uploadSink
  const maxDeckJson = options.maxDeckJsonBytes ?? MAX_DECK_JSON_BYTES
  const { dataDir, upload, checker } = options
  const root = join(dataDir, 'tmp', `publish-${randomUUID()}`)
  const archive = join(root, 'upload.tar.gz')
  const staging = join(root, 'staging')
  const dist = join(root, 'dist')
  let editionDir = ''
  let deckBytes = 0
  let checked = false
  let parsed: unknown
  let fileMap: FileMap | null = null
  /** The `media/<filename>` paths `materialize` linked: in `files()`, not in `received()`. */
  const linked = new Set<string>()

  /** A checker message without the workspace's absolute path. */
  const scrub = (text: string) => text.split(`${dist}/`).join('').split(dist).join('')

  return {
    receive: () =>
      receiveUpload({
        upload,
        maxUploadBytes: options.maxUploadBytes,
        root,
        archive,
        sink,
        uploadDeadlineMs: options.uploadDeadlineMs,
      }),

    async unpack(urlEdition) {
      await mkdir(staging)
      try {
        await extractEdition(createReadStream(archive), staging, options.limits ?? EDITION_LIMITS)
      } catch (error) {
        if (error instanceof ExtractError) return [{ where: 'archive', message: error.message }]
        throw error
      }
      // The layout of an edition: deck.json and media/<file>, nothing else.
      const issues: PublishIssue[] = []
      const layout = 'An edition holds deck.json and media/<file> only.'
      let hasDeck = false
      for (const entry of await readdir(staging, { withFileTypes: true })) {
        if (entry.name === 'deck.json' && entry.isFile()) hasDeck = true
        else if (entry.name === 'media' && entry.isDirectory()) {
          for (const media of await readdir(join(staging, 'media'), { withFileTypes: true }))
            if (!media.isFile())
              issues.push({
                where: 'archive',
                message: `Unexpected ${quoted(`media/${media.name}`)}. ${layout}`,
              })
        } else
          issues.push({ where: 'archive', message: `Unexpected ${quoted(entry.name)}. ${layout}` })
      }
      if (!hasDeck) issues.push({ where: 'archive', message: `deck.json is missing. ${layout}` })
      if (issues.length) return issues.slice(0, MAX_ISSUES)
      const deckSize = (await stat(join(staging, 'deck.json'))).size
      deckBytes = deckSize
      if (deckSize > maxDeckJson)
        return [
          {
            where: 'deck.json',
            message: `deck.json is ${deckSize} bytes; the hub accepts at most ${maxDeckJson}.`,
          },
        ]
      // The checker requires deck.edition to equal the directory's name: the directory is named
      // after deck.edition when it is usable, so that a different edition than the URL's is
      // reported as a mismatch (409) rather than as a format error. The edition is scanned, not
      // parsed: the document is parsed only once the checker has accepted it (deckJson).
      const declared = declaredEdition(await readFile(join(staging, 'deck.json'), 'utf8'))
      const name = declared !== undefined && isEditionCode(declared) ? declared : urlEdition
      await mkdir(dist)
      editionDir = join(dist, name)
      await rename(staging, editionDir)
      return []
    },

    deckJsonBytes: () => deckBytes,

    async materialize(held, forget) {
      const declared = declaredMedia(await readFile(join(editionDir, 'deck.json'), 'utf8'))
      // Unreadable media[]: nothing to link, the checker reports the real error.
      if (declared === undefined) return []
      const mediaDir = resolve(editionDir, 'media')
      const inArchive = new Set(await readdir(mediaDir).catch(() => [] as string[]))
      const issues: PublishIssue[] = []
      const wanted = new Map<string, string>()
      for (const entry of declared) {
        if (inArchive.has(entry.filename) || wanted.has(entry.filename)) continue
        // The name is checked before anything is created: the link must land in media/.
        if (
          !isMediaFilename(entry.filename) ||
          dirname(resolve(mediaDir, entry.filename)) !== mediaDir
        ) {
          issues.push({
            where: 'deck.json',
            message: `media[] lists ${quoted(entry.filename)}, which is not a valid file name.`,
          })
          continue
        }
        wanted.set(entry.filename, entry.sha256)
      }
      if (issues.length)
        return cappedIssues(issues, (count) => ({
          where: 'deck.json',
          message: `…and ${count} more invalid file names.`,
        }))
      if (wanted.size === 0) return []
      const asked = [...new Set(wanted.values())].filter(isSha256)
      const holds = asked.length ? await held(asked) : new Set<string>()
      for (const [filename, sha256] of wanted)
        if (!holds.has(sha256)) issues.push(notUploaded(filename))
      if (issues.length) return cappedIssues(issues, moreToUpload)
      await mkdir(mediaDir, { recursive: true })
      const gone = new Set<string>()
      for (const [filename, sha256] of wanted) {
        // Same filesystem (both under dataDir): a link, never a copy, so EXDEV is a server error.
        // A holding whose blob is gone is reported as not held, and forgotten: the next "missing"
        // query asks for the file, and uploading it again restores the blob.
        try {
          await link(blobPath(dataDir, sha256), join(mediaDir, filename))
        } catch (error) {
          if (Reflect.get(Object(error), 'code') !== 'ENOENT') throw error
          issues.push(notUploaded(filename))
          gone.add(sha256)
          continue
        }
        linked.add(`media/${filename}`)
      }
      if (gone.size) await forget([...gone])
      return cappedIssues(issues, moreToUpload)
    },

    async check() {
      let issues
      try {
        issues = await checker.check(dist)
      } catch (error) {
        if (!(error instanceof CheckerOutOfMemory)) throw error
        return [
          {
            where: 'deck.json',
            message:
              'deck.json is too complex for the hub to check (the checker ran out of memory). Split the deck or simplify its structure.',
          },
        ]
      }
      checked = issues.length === 0
      const shown: PublishIssue[] = issues.slice(0, MAX_ISSUES).map((issue) => ({
        where: issue.where || 'deck.json',
        message: scrub(issue.message) + (issue.line === null ? '' : ` (line ${issue.line})`),
      }))
      if (issues.length > MAX_ISSUES)
        shown.push({
          where: 'deck.json',
          message: `…and ${issues.length - MAX_ISSUES} more errors.`,
        })
      return shown
    },

    async deckJson() {
      if (!checked) throw new Error('deckJson() before a passed check()')
      parsed ??= JSON.parse(await readFile(join(editionDir, 'deck.json'), 'utf8')) as unknown
      return parsed
    },

    async files() {
      if (fileMap) return fileMap
      const map: Record<string, { sha256: string; size: number }> = {
        'deck.json': await sha256File(join(editionDir, 'deck.json')),
      }
      const mediaDir = join(editionDir, 'media')
      const media = await readdir(mediaDir).catch(() => [] as string[])
      for (const name of media.sort()) map[`media/${name}`] = await sha256File(join(mediaDir, name))
      fileMap = map
      return map
    },

    received() {
      // As keep(): the files that were compared, less the linked ones.
      if (!fileMap) return Promise.reject(new Error('received() before files()'))
      return Promise.resolve(
        Object.fromEntries(Object.entries(fileMap).filter(([name]) => !linked.has(name))),
      )
    },

    async compat(previousDeckJsonSha256) {
      return checker.compat(
        blobPath(dataDir, previousDeckJsonSha256),
        join(editionDir, 'deck.json'),
      )
    },

    async keep() {
      // files() ran at step 8: keep() stores exactly the files that were compared, less the ones
      // linked from blobs already stored.
      if (!fileMap) throw new Error('keep() before files()')
      for (const [name, expected] of Object.entries(fileMap)) {
        if (linked.has(name)) continue
        const stored = await putBlob(dataDir, join(editionDir, name))
        if (stored.sha256 !== expected.sha256)
          throw new Error(`File changed while publishing: ${name}`)
      }
    },

    async dispose() {
      upload.body?.destroy()
      await rm(root, { recursive: true, force: true })
    },
  }
}
