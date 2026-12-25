/**
 * The kit's own files in a site (6 December 2026, after a site's first update with these tools:
 * its pre-lot judged the kit's new scripts as the site's code). A site's ratchets judge the site's
 * code; the kit's files are judged in the kit's suite, with the kit's own ratchets.
 *
 * A kit file is a path the kit holds at the version of .starter.json, in a piece the site has, not
 * per site nor ignored: what `pnpm starter:update` writes. The manifest's patterns alone are not
 * enough (the socle's `src/**` also covers the site's own pages and routes), so the kit is read:
 * `--kit <repository>`, else SITE_STARTER_REPOSITORY, else the record's repository. In the kit
 * itself (no .starter.json), there is none: everything is judged.
 */
import { existsSync, readFileSync } from 'node:fs'
import { fetchStarter, listFiles, resolveRef, show } from '../starter/git.mjs'
import { parseManifest, sharedFiles } from '../starter/manifest.mjs'
import { option } from './outils.mjs'

/**
 * The kit's files among `paths`: those of a piece the site has, neither per site nor ignored.
 * @param {import('../starter/manifest.mjs').Manifest} manifest
 * @param {string[]} paths the kit's files at the recorded version
 * @param {{ pieces: string[], ignore?: string[] }} record
 * @returns {Set<string>}
 */
export const kitOwned = (manifest, paths, record) =>
  new Set(sharedFiles(manifest, paths, record.pieces, record.ignore ?? []))

/**
 * The kit's files in the site at `root`, or null when the site has no .starter.json (the kit
 * itself) or the kit cannot be read (then a warning: everything is judged, nothing is skipped).
 * @param {string} root @param {string[]} argv
 * @returns {Set<string> | null}
 */
export function kitFiles(root, argv) {
  const recordPath = `${root}/.starter.json`
  if (!existsSync(recordPath)) return null
  const record = JSON.parse(readFileSync(recordPath, 'utf8'))
  const repository =
    option(argv, '--kit') ?? process.env['SITE_STARTER_REPOSITORY'] ?? record.repository
  let starter
  try {
    starter = fetchStarter(repository)
    const version = resolveRef(starter.dir, record.version)
    const manifest = show(starter.dir, version, 'starter.json')
    if (!manifest) throw new Error(`pas de starter.json à ${String(record.version).slice(0, 7)}`)
    return kitOwned(
      parseManifest(manifest.toString('utf8')),
      listFiles(starter.dir, version),
      record,
    )
  } catch (error) {
    console.warn(
      `! Fichiers du kit illisibles (${repository} : ${error instanceof Error ? error.message : String(error)}) : tout est jugé, ceux du kit compris. --kit <dossier du kit> ou SITE_STARTER_REPOSITORY.`,
    )
    return null
  } finally {
    starter?.cleanup()
  }
}
