// Copies the engrami checker library (Python) into vendor/engrami, from the sibling checkout of
// NayanChauveau/engrami: the production image installs it from there (Dockerfile), so the build
// never fetches it from the network. Run it again, then commit, to move to a newer library.
//
//   node scripts/vendor-engrami.mjs [--source ../engrami]
//
// Only the package itself is copied (.py files and py.typed, no __pycache__), and
// vendor/engrami/SOURCE records the commit it came from.
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options: { source: { type: 'string', default: '../engrami' } } })
const checkout = resolve(values.source)
const library = join(checkout, 'cli/src/engrami')
const target = resolve('vendor/engrami')
const packageDir = join(target, 'engrami')

if (!existsSync(join(library, '__main__.py'))) {
  console.error(`Bibliothèque engrami introuvable : ${library} (option --source).`)
  process.exit(1)
}
const git = (...args) => execFileSync('git', ['-C', checkout, ...args], { encoding: 'utf8' }).trim()
const commit = git('rev-parse', 'HEAD')
const changed = git('status', '--porcelain', '--', 'cli/src/engrami')

/** Relative paths of the files to copy: .py and py.typed, never caches. */
function packageFiles(folder = '') {
  return readdirSync(join(library, folder), { withFileTypes: true }).flatMap((entry) => {
    const path = folder ? `${folder}/${entry.name}` : entry.name
    if (entry.isDirectory()) return entry.name === '__pycache__' ? [] : packageFiles(path)
    return entry.isFile() && (entry.name.endsWith('.py') || entry.name === 'py.typed') ? [path] : []
  })
}

rmSync(packageDir, { recursive: true, force: true })
const files = packageFiles()
for (const path of files) {
  mkdirSync(join(packageDir, path, '..'), { recursive: true })
  cpSync(join(library, path), join(packageDir, path))
}
writeFileSync(join(target, 'SOURCE'), `NayanChauveau/engrami ${commit} cli/src/engrami\n`)
console.log(`vendor/engrami : ${files.length} fichiers copiés depuis ${commit.slice(0, 12)}.`)
if (changed)
  console.warn(
    'Attention : la copie de travail de engrami a des modifications non commitées dans cli/src/engrami ; SOURCE ne les décrit pas.',
  )
