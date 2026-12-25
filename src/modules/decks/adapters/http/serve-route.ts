import { open } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { getPayload } from 'payload'
import config from '@payload-config'
import { hubDataDir } from '../../composition'
import { serveDeckFile } from '../../server'
import { blobPath } from '../files/blob-store'
import { serveResponse, type ServeIo } from './serve-response'

const io: ServeIo = {
  serve: async (request) => serveDeckFile(await getPayload({ config }), request),
  // Streamed from the content-addressed blob, never read whole into memory. The read stream
  // closes the file at its end, or when the client goes away (the web stream is cancelled).
  open: async (sha256) => {
    const file = await open(blobPath(hubDataDir(), sha256), 'r')
    return Readable.toWeb(file.createReadStream()) as unknown as ReadableStream<Uint8Array>
  },
}

/**
 * `GET /d/<handle>/<deck-id>/index.json`, `…/<edition>/deck.json` and `…/<edition>/media/<file>`:
 * the format's "Publishing layout", which the Engrami add-on reads from `<base>/<edition>/`.
 * Public and read-only, and not subject to the site's maintenance (like publishing): an author
 * tests a pending deck by its address before the site opens. No Range support (no Accept-Ranges).
 */
export const GET = (request: Request): Promise<Response> => serveResponse(request, false, io)
export const HEAD = (request: Request): Promise<Response> => serveResponse(request, true, io)
