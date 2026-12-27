import { randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Writable } from 'node:stream'
import type { MediaChunkWorkspace } from '../../application/media'
import type { PublishIssue } from '../../application/publish'
import { isSha256, MAX_MEDIA_FILE_BYTES, type MediaRef } from '../../domain/media'
import { putBlob } from './blob-store'
import { EDITION_LIMITS, ExtractError, extractEdition, type ExtractLimits } from './extract'
import { MAX_ISSUES, receiveUpload, sha256File, uploadSink, type Upload } from './workspace'

const quoted = (name: string) => JSON.stringify(name.length > 120 ? `${name.slice(0, 120)}…` : name)
const LAYOUT = 'A media chunk holds files named by their sha256 at its root, nothing else.'

/**
 * One media chunk in `dataDir/tmp/media-<uuid>`: the received archive and its files, removed by
 * `dispose`. The limits are an edition's (20 000 files, 500 MiB decompressed), and each file at
 * most `MAX_MEDIA_FILE_BYTES`, refused during the extraction. Every file is hashed by `verify`
 * before `keep` stores anything, so a chunk with one wrong file leaves no blob behind.
 */
export function mediaChunkWorkspace(options: {
  dataDir: string
  maxUploadBytes: number
  upload: Upload
  limits?: ExtractLimits
  maxFileBytes?: number
  /** Time allowed to receive the whole body, `UPLOAD_DEADLINE_MS` by default. */
  uploadDeadlineMs?: number
  /** Where the received body is written (tests inject a failing one). */
  sink?: (path: string) => Writable
}): MediaChunkWorkspace {
  const { dataDir, upload } = options
  const maxFile = options.maxFileBytes ?? MAX_MEDIA_FILE_BYTES
  const root = join(dataDir, 'tmp', `media-${randomUUID()}`)
  const archive = join(root, 'upload.tar.gz')
  const staging = join(root, 'files')
  /** The files of the chunk, by name (their claimed sha256), once `unpack` accepted them. */
  let names: string[] = []
  let verified: MediaRef[] | null = null

  return {
    receive: () =>
      receiveUpload({
        upload,
        maxUploadBytes: options.maxUploadBytes,
        root,
        archive,
        sink: options.sink ?? uploadSink,
        uploadDeadlineMs: options.uploadDeadlineMs,
      }),

    async unpack() {
      await mkdir(staging)
      try {
        // Each file is cut off at the media limit while it is extracted, never written out whole.
        await extractEdition(createReadStream(archive), staging, {
          subject: 'The media chunk',
          ...(options.limits ?? EDITION_LIMITS),
          maxFileBytes: maxFile,
        })
      } catch (error) {
        if (error instanceof ExtractError)
          return [
            {
              where: error.code === 'too_large' && error.path ? error.path : 'archive',
              message: error.message,
            },
          ]
        throw error
      }
      const issues: PublishIssue[] = []
      const accepted: string[] = []
      for (const entry of await readdir(staging, { withFileTypes: true })) {
        if (!entry.isFile() || !isSha256(entry.name)) {
          issues.push({ where: 'archive', message: `Unexpected ${quoted(entry.name)}. ${LAYOUT}` })
          continue
        }
        accepted.push(entry.name)
      }
      if (issues.length) return issues.slice(0, MAX_ISSUES)
      names = accepted.sort()
      return []
    },

    async verify() {
      const issues: PublishIssue[] = []
      const refs: MediaRef[] = []
      for (const name of names) {
        const computed = await sha256File(join(staging, name))
        if (computed.sha256 === name) refs.push({ sha256: name, size: computed.size })
        else
          issues.push({
            where: name,
            message: `This file's content has the sha256 ${computed.sha256}, not its name. Name each file by the sha256 of its bytes.`,
          })
      }
      if (issues.length) return issues
      verified = refs
      return []
    },

    files() {
      if (!verified) return Promise.reject(new Error('files() before a passed verify()'))
      return Promise.resolve(verified)
    },

    async keep() {
      if (!verified) throw new Error('keep() before a passed verify()')
      for (const file of verified) {
        const stored = await putBlob(dataDir, join(staging, file.sha256))
        if (stored.sha256 !== file.sha256)
          throw new Error(`File changed while storing media: ${file.sha256}`)
      }
    },

    async dispose() {
      upload.body?.destroy()
      await rm(root, { recursive: true, force: true })
    },
  }
}
