// The pnpm workspaces a site added next to it (mobile/, packages/*) that declare a `check` script:
// `pnpm test --group=static` runs each of them (tests/run.mjs). The starter itself has none.
import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

/** @returns {Promise<{ name: string, dir: string }[]>} in path order */
export async function workspaceChecks(root) {
  const dirs = ['mobile']
  if (existsSync(join(root, 'packages')))
    for (const entry of await readdir(join(root, 'packages'), { withFileTypes: true }))
      if (entry.isDirectory()) dirs.push(`packages/${entry.name}`)
  const found = []
  for (const dir of dirs.sort()) {
    const file = join(root, dir, 'package.json')
    if (!existsSync(file)) continue
    const manifest = JSON.parse(await readFile(file, 'utf8'))
    if (typeof manifest.scripts?.check === 'string')
      found.push({ name: String(manifest.name ?? dir), dir })
  }
  return found
}
