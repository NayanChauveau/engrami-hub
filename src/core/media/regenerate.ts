import { existsSync } from 'node:fs'
import path from 'node:path'
import type { Payload, PayloadRequest } from 'payload'

/**
 * Re-runs every public image through its upload settings (Media: original capped and re-encoded,
 * sizes made): for images imported before the sizes existed. Same record, same file name
 * (overwriteExistingFiles). A missing file is reported and left alone. Returns the counts.
 */
export async function regenerateMediaSizes(payload: Payload, req?: PayloadRequest) {
  const upload = payload.collections.media.config.upload
  const directory = typeof upload === 'object' ? upload.staticDir : undefined
  if (!directory) return { done: 0, missing: 0 }
  const { docs } = await payload.find({
    collection: 'media',
    depth: 0,
    pagination: false,
    select: { filename: true },
    ...(req ? { req } : {}),
  })
  let done = 0
  let missing = 0
  for (const doc of docs) {
    const filename = (doc as { filename?: string | null }).filename
    const filePath = filename ? path.join(directory, filename) : null
    if (!filePath || !existsSync(filePath)) {
      missing++
      payload.logger.warn({ media: doc.id }, 'Image publique sans fichier : tailles non refaites.')
      continue
    }
    await payload.update({
      collection: 'media',
      id: doc.id,
      data: {},
      filePath,
      overwriteExistingFiles: true,
      ...(req ? { req } : {}),
    })
    done++
  }
  return { done, missing }
}
