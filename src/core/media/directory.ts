import path from 'node:path'

/**
 * Where the site's files live when MEDIA_DIR is not set (relative: from the server's folder).
 * @public for the site's scripts and the tests.
 */
export const DEFAULT_MEDIA_DIR = 'storage/media'

/**
 * The folder of the site's files, or one of its subfolders (`mediaDirectory('private',
 * 'portraits')`): the one reading of MEDIA_DIR for the kit and its sites, instead of each upload,
 * store and export reading it with its own default. An absolute MEDIA_DIR is kept as it is; a
 * relative one, like its default, is read from the folder the server started in.
 * @public for the site's modules (a private store, an export, a script).
 */
export function mediaDirectory(...parts: readonly string[]): string {
  // Runtime volume: never traced into the application bundle.
  return path.resolve(
    /* turbopackIgnore: true */ process.env['MEDIA_DIR'] || DEFAULT_MEDIA_DIR,
    ...parts,
  )
}
