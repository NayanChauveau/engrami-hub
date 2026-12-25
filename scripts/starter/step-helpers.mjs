// What the starter's migration steps share (scripts/starter/steps/): finding a file's real imports,
// rewriting them, moving files the starter handed over to the site and making every import of them
// follow. A step imports it as `../step-helpers.mjs`: the update puts the target version's copy
// next to the steps it plays (scripts/starter/steps.mjs). Standard library only.
//
// One reader of imports for every step (constat de la 00, 24 décembre 2026) : a step rewrites a
// real import only, never a string that names a path, an import written in a string (a test's
// fixture) or a comment. A site whose tests cite a path sees it unchanged.
import { dirname, join, normalize, relative } from 'node:path'

const CODE = /\.(?:[cm]?[jt]sx?)$/
const LISTS = /\.json$/
/**
 * The manifests (the site's own starter.json, .starter.json): their handedOver keys name each file
 * at its old place on purpose, the update finds it by them. A step never rewrites them.
 */
export const MANIFESTS = ['starter.json', '.starter.json']
const EXTENSION = /\.(?:[cm]?[jt]sx?)$/
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// What comes right before a module specifier, in code: `from`, `import(`, `require(`, or `import`
// alone (`import './styles.css'`). Not a method (`Array.from('…')`, `x.import(…)`).
const BEFORE_SPECIFIER = /(?:^|[^\w$.])(?:from|import\s*\(|require\s*\(|import)\s*$/
const STATEMENT = /(?:^|[^\w$.])(?:import|export)\b/g
// Where a `/` starts a regular expression rather than a division.
const BEFORE_REGEX =
  /(?:^|[(,=:[!&|?{};+\-*%<>~^]|(?:^|[^\w$])(?:return|typeof|case|do|else|in|of|new|delete|void|throw|instanceof|yield|await))$/

/**
 * Each module specifier of a real import in `text`: `import … from '…'`, `export … from '…'`,
 * `import '…'`, `import('…')`, `require('…')`. Strings, template literals, comments and regular
 * expressions are read past, never taken for an import. A JSX text with a lone apostrophe ends its
 * false string at the end of its line: the imports are still found.
 * @returns {{ start: number, end: number, specifier: string, statement: string }[]} `start`/`end`:
 *   the specifier's place in `text`, quotes left out; `statement`: the code before it, from its
 *   `import`/`export` keyword (`import { Button, type Props } from`), strings left out.
 */
export function importsOf(text) {
  const found = []
  const n = text.length
  // The code read so far, strings and comments each left as a mark: what precedes a token.
  let code = ''
  let depth = 0
  const templates = [] // for each open `${` of a template literal, the depth that closes it
  /** From `i`, inside a template literal: past its end, or past a `${` (then `open`). */
  const template = (i) => {
    for (let j = i; j < n; j++) {
      if (text[j] === '\\') j++
      else if (text[j] === '`') return { at: j + 1, open: false }
      else if (text[j] === '$' && text[j + 1] === '{') return { at: j + 2, open: true }
    }
    return { at: n, open: false }
  }
  const enterTemplate = (i) => {
    const { at, open } = template(i)
    if (open) {
      templates.push(depth)
      depth++
    }
    code += open ? '"" + (' : '""'
    return at
  }
  /** The statement a specifier belongs to, from the code right before it. */
  const statementOf = (recent) => {
    if (/require\s*\(\s*$/.test(recent)) return 'require('
    if (/import\s*\(\s*$/.test(recent)) return 'import('
    const window = code.slice(-2000)
    let last = -1
    for (const match of window.matchAll(STATEMENT)) last = match.index + match[0].search(/[ie]/)
    return last === -1 ? '' : window.slice(last).trim()
  }
  let i = 0
  while (i < n) {
    const c = text[i]
    const next = text[i + 1]
    if (c === '/' && next === '/') {
      const end = text.indexOf('\n', i)
      i = end === -1 ? n : end
    } else if (c === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2)
      i = end === -1 ? n : end + 2
      code += ' '
    } else if (c === "'" || c === '"') {
      let j = i + 1
      while (j < n && text[j] !== c && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1
      const recent = code.slice(-80)
      if (BEFORE_SPECIFIER.test(recent))
        found.push({
          start: i + 1,
          end: Math.min(j, n),
          specifier: text.slice(i + 1, j),
          statement: statementOf(recent),
        })
      code += '""'
      i = j + 1
    } else if (c === '`') {
      i = enterTemplate(i + 1)
    } else if (c === '/' && BEFORE_REGEX.test(code.trimEnd())) {
      let j = i + 1
      let inClass = false
      while (j < n && text[j] !== '\n') {
        if (text[j] === '\\') j++
        else if (text[j] === '[') inClass = true
        else if (text[j] === ']') inClass = false
        else if (text[j] === '/' && !inClass) break
        j++
      }
      j++
      while (j < n && /[a-z]/i.test(text[j])) j++
      code += '""'
      i = j
    } else if (c === '}' && templates.length && depth - 1 === templates[templates.length - 1]) {
      depth--
      templates.pop()
      code += ')'
      i = enterTemplate(i + 1)
    } else {
      if (c === '{') depth++
      else if (c === '}') depth--
      code += c
      i++
    }
  }
  return found
}

/**
 * `text` with each real import's specifier given by `rewrite(specifier, statement)` (the same to
 * leave it). Nothing else of the file changes.
 * @param {string} text
 * @param {(specifier: string, statement: string) => string} rewrite
 */
export function rewriteImports(text, rewrite) {
  let result = text
  for (const { start, end, specifier, statement } of importsOf(text).reverse()) {
    const next = rewrite(specifier, statement)
    if (next !== specifier) result = result.slice(0, start) + next + result.slice(end)
  }
  return result
}

/** `src/core/ui/button.tsx` → `core/ui/button`: what any import of the file ends with. */
const tail = (path) => path.replace(/^src\//, '').replace(EXTENSION, '')

/** The relative specifier from the file `from` to the module `to` (paths from the site's root). */
export function specifierFrom(from, to) {
  const path = relative(dirname(from), to.replace(EXTENSION, ''))
  return path.startsWith('.') ? path : `./${path}`
}

/**
 * Inside a moved file: each relative import, read from where the file was, now written from where
 * it is (to the moved place of its target when the target moved too).
 */
function relocated(text, from, to, moved) {
  return rewriteImports(text, (specifier) => {
    if (!/^\.{1,2}\//.test(specifier)) return specifier
    const target = normalize(join(dirname(from), specifier))
    const landed = moved.find(({ from: old }) => old.replace(EXTENSION, '') === target)
    return specifierFrom(to, landed ? landed.to : target)
  })
}

/**
 * `specifier` (an import in code, `@/…` or a relative path) when it ends with a moved file: now
 * ending with its new place, its extension kept. Both places under src/.
 */
function movedSpecifier(specifier, moves) {
  for (const { from, to } of moves) {
    const old = new RegExp(`^(.*?)${escape(tail(from))}((?:\\.[cm]?[jt]sx?)?)$`).exec(specifier)
    if (!old) continue
    const moved = `${old[1]}${tail(to)}${old[2]}`
    // The site's design system is imported by its own alias, as the architecture asks of a module
    // (tests/architecture.test.ts): `@/site/ui/…` becomes `@ds/…` (bug seen going up to prochaine).
    return moved.startsWith('@/site/ui/') ? `@ds/${moved.slice('@/site/ui/'.length)}` : moved
  }
  return specifier
}

/**
 * In a JSON list (the dead code's, a ratchet's), any quoted name of a moved file, now its new
 * place: a list names files, it has no import.
 */
function movedInList(text, moves) {
  let result = text
  for (const { from, to } of moves)
    result = result.replace(
      new RegExp(`(['"][^'"\\n]*?)${escape(tail(from))}(?=(?:\\.[cm]?[jt]sx?)?(?:['"]|\\s))`, 'g'),
      (_, before) => `${before}${tail(to)}`,
    )
  return result
}

/**
 * Moves each file of `moves` ({ from, to }, paths from the site's root) the site still has at its
 * old place, its relative imports written again, unless the update already put the starter's new
 * version at `to`; then makes the site's imports of them follow. The starter's own tools
 * (scripts/) and core (src/core/) are never rewritten: an update brings them.
 */
export function moveAndFollow(site, moves) {
  for (const { from, to } of moves) {
    if (!site.exists(from)) continue
    if (!site.exists(to)) site.write(to, relocated(site.read(from) ?? '', from, to, moves))
    site.remove(from)
  }
  for (const path of site.files()) {
    if (path.startsWith('scripts/') || path.startsWith('src/core/') || MANIFESTS.includes(path))
      continue
    const json = LISTS.test(path)
    if (!json && !CODE.test(path)) continue
    const text = site.read(path)
    if (text === null) continue
    const next = json
      ? movedInList(text, moves)
      : rewriteImports(text, (specifier) => movedSpecifier(specifier, moves))
    if (next !== text) site.write(path, next)
  }
}

/** Where a specifier of the file `file` points, from the site's root, without extension. */
function pointsTo(file, specifier) {
  if (specifier.startsWith('@/')) return `src/${specifier.slice(2)}`.replace(EXTENSION, '')
  if (!specifier.startsWith('.')) return null
  return normalize(join(dirname(file), specifier)).replace(EXTENSION, '')
}

/**
 * A file of the core that became one of the starter's packages (`from`, a path from the site's
 * root without extension, e.g. src/core/errors/scrub; `to`, the package's source with its
 * extension, e.g. packages/errors/src/scrub.ts): the update removed the old file and brought the
 * package; each real import of the old one in the site now takes the package, by its alias
 * (`@packages/…`) or a relative path, read with its extension as the package's sources are. The
 * core, the starter's tools, the package and the manifests are never rewritten.
 */
export function followToPackage(site, from, to) {
  const folder = to.split('/').slice(0, 2).join('/')
  for (const path of site.files()) {
    if (!CODE.test(path) || MANIFESTS.includes(path)) continue
    if (
      path.startsWith('scripts/') ||
      path.startsWith('src/core/') ||
      path.startsWith(`${folder}/`)
    )
      continue
    const text = site.read(path)
    if (text === null) continue
    const next = rewriteImports(text, (specifier) => {
      if (pointsTo(path, specifier) !== from) return specifier
      return specifier.startsWith('@/') ? `@${to}` : `${specifierFrom(path, to)}.ts`
    })
    if (next !== text) site.write(path, next)
  }
}

/**
 * Removes, among `paths` (files handed over to the site), those nothing else of the site imports,
 * over and over until none goes (a primitive only another unused one imported goes too). A site
 * keeps the starter's components it draws with, never dead code. Any quoted mention keeps a file:
 * wrongly kept beats wrongly removed.
 * @returns {string[]} the files removed
 */
export function pruneUnused(site, paths) {
  const removed = []
  for (let changed = true; changed;) {
    changed = false
    const sources = site
      .files()
      .filter((path) => CODE.test(path) && !removed.includes(path))
      .map((path) => ({ path, text: site.read(path) ?? '' }))
    for (const path of paths) {
      if (removed.includes(path) || !site.exists(path)) continue
      const pattern = new RegExp(`['"][^'"\\n]*${escape(tail(path))}(?:\\.[cm]?[jt]sx?)?['"]`)
      // A file of the site's design system is also imported by its alias (@ds/…, movedSpecifier).
      const alias = path.startsWith('src/site/ui/')
        ? new RegExp(
            `['"]@ds/${escape(path.slice('src/site/ui/'.length).replace(EXTENSION, ''))}(?:\\.[cm]?[jt]sx?)?['"]`,
          )
        : null
      const used = (text) => pattern.test(text) || (alias !== null && alias.test(text))
      if (sources.some((source) => source.path !== path && used(source.text))) continue
      site.remove(path)
      removed.push(path)
      changed = true
    }
  }
  return removed
}
