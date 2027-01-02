import { readdir, readFile } from 'node:fs/promises'
import { join, normalize, dirname } from 'node:path'
import ts from 'typescript'

/** Every .ts and .tsx file under `root`, with its source. */
export async function sourceFiles(root: string): Promise<{ path: string; source: string }[]> {
  const entries = await readdir(root, { withFileTypes: true, recursive: true })
  const files = entries
    .filter((entry) => entry.isFile() && /\.(ts|tsx)$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
  return Promise.all(files.map(async (path) => ({ path, source: await readFile(path, 'utf8') })))
}

/**
 * Static, type-only, re-export and dynamic import specifiers of one file; with `runtime`, only those
 * that load code when the file loads: neither type-only imports nor import types (gone at run
 * time), nor import() (loaded when called, the way to break a cycle on purpose).
 */
function specifiers(path: string, source: string, { runtime = false } = {}): string[] {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, false)
  const found: string[] = []
  const typeOnly = (node: ts.ImportDeclaration | ts.ExportDeclaration) =>
    ts.isImportDeclaration(node)
      ? node.importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword
      : node.isTypeOnly
  const visit = (node: ts.Node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      !(runtime && typeOnly(node))
    )
      found.push(node.moduleSpecifier.text)
    if (
      !runtime &&
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] &&
      ts.isStringLiteral(node.arguments[0])
    )
      found.push(node.arguments[0].text)
    if (
      !runtime &&
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    )
      found.push(node.argument.literal.text)
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

/**
 * Repository path an import points to (`src/...`), or null for a package. A slot (`@slot/<name>`)
 * counts as the site's file, src/site/slots/<name>, even when the core's default answers it: only
 * the layers allowed to import the site may import a slot.
 */
function target(from: string, specifier: string): string | null {
  if (specifier.startsWith('@/')) return normalize(join('src', specifier.slice(2)))
  if (specifier.startsWith('@ds/')) return normalize(join('src/site/ui', specifier.slice(4)))
  if (specifier.startsWith('@slot/')) return normalize(join('src/site/slots', specifier.slice(6)))
  if (specifier === '@payload-config') return 'src/payload.config.ts'
  if (specifier.startsWith('.')) return normalize(join(dirname(from), specifier))
  return null
}

/**
 * Repository paths (`src/...`) one file imports, packages left out.
 * @public scripts/remove-module.mjs loads this file at run time, out of knip's sight.
 */
export const importedPaths = (path: string, source: string): string[] =>
  specifiers(path, source).flatMap((specifier) => target(path, specifier) ?? [])

/**
 * The import cycles (nœud dependency-cruiser, 6 December 2026): each group of files that load one
 * another at run time, in a loop. A cycle makes the load order matter (a value read before it is
 * set) and ties the files together for good. Type-only imports and import() do not count. Paths resolved as TypeScript does: the file, .ts, .tsx, or the folder's index.
 */
export function importCycles(files: readonly { path: string; source: string }[]): string[][] {
  const known = new Set(files.map((file) => file.path))
  const resolve = (path: string) =>
    [path, `${path}.ts`, `${path}.tsx`, `${path}/index.ts`, `${path}/index.tsx`].find((candidate) =>
      known.has(candidate),
    )
  const graph = new Map(
    files.map((file) => [
      file.path,
      [
        ...new Set(
          specifiers(file.path, file.source, { runtime: true }).flatMap((specifier) => {
            const path = target(file.path, specifier)
            return (path && resolve(path)) ?? []
          }),
        ),
      ],
    ]),
  )
  // Tarjan's strongly connected components, without recursion (deep import chains).
  let counter = 0
  const index = new Map<string, number>()
  const low = new Map<string, number>()
  const stack: string[] = []
  const onStack = new Set<string>()
  const cycles: string[][] = []
  for (const start of graph.keys()) {
    if (index.has(start)) continue
    const work: { node: string; next: number }[] = [{ node: start, next: 0 }]
    index.set(start, counter)
    low.set(start, counter++)
    stack.push(start)
    onStack.add(start)
    while (work.length) {
      const frame = work[work.length - 1]
      if (!frame) break
      const edges = graph.get(frame.node) ?? []
      const next = edges[frame.next++]
      if (next !== undefined) {
        if (!index.has(next)) {
          index.set(next, counter)
          low.set(next, counter++)
          stack.push(next)
          onStack.add(next)
          work.push({ node: next, next: 0 })
        } else if (onStack.has(next))
          low.set(frame.node, Math.min(low.get(frame.node) ?? 0, index.get(next) ?? 0))
        continue
      }
      work.pop()
      const parent = work[work.length - 1]
      if (parent)
        low.set(parent.node, Math.min(low.get(parent.node) ?? 0, low.get(frame.node) ?? 0))
      if (low.get(frame.node) !== index.get(frame.node)) continue
      const group: string[] = []
      let member: string | undefined
      do {
        member = stack.pop()
        if (member === undefined) break
        onStack.delete(member)
        group.push(member)
      } while (member !== frame.node)
      if (group.length > 1 || edges.includes(frame.node)) cycles.push(group.sort())
    }
  }
  return cycles.sort((a, b) => (a[0] ?? '').localeCompare(b[0] ?? ''))
}

const moduleOf = (path: string) => /^src\/modules\/([^/]+)\//.exec(path)?.[1]

/**
 * The site's design system (`@ds/<name>`, src/site/ui): its own components, the starter's shadcn
 * primitives dressed in its look. The presentation of a site's own module (src/modules/<m>/ui) may
 * draw with it, through the alias; nothing else of a module may, nor a module of the starter (it
 * must work on any site), nor the core.
 */
function designSystemImport(
  path: string,
  specifier: string,
  own: string,
  starterModules: readonly string[],
): boolean {
  return (
    specifier.startsWith('@ds/') &&
    path.startsWith(`src/modules/${own}/ui/`) &&
    !starterModules.includes(own)
  )
}

/** A file of a module's site folder: the site's own look of that module (refonte du kit, K6b). */
const siteLook = (path: string) => /^src\/modules\/[^/]+\/site\//.test(path)

/**
 * Layer rules: the core imports nothing from modules, the site layer, routes or scripts; a module
 * imports another module only if it declares it, and nothing from the site layer, routes, scripts
 * or the module registry, but for the site's design system in the presentation of a site's own
 * module (`@ds/*`), and the site layer in a module's site folder (its pages, the site's own). Messages read "<path>: <reason> (<specifier>)".
 */
export function importViolations(
  files: readonly { path: string; source: string }[],
  dependencies: Record<string, readonly string[]>,
  { starterModules = [] }: { starterModules?: readonly string[] } = {},
): string[] {
  const violations: string[] = []
  for (const { path, source } of files) {
    const own = moduleOf(path)
    for (const specifier of specifiers(path, source)) {
      const to = target(path, specifier)
      if (!to) continue
      if (path.startsWith('src/core/')) {
        if (/^src\/(modules|site|app|scripts)(\/|$)/.test(to))
          violations.push(`${path}: le core importe une couche supérieure (${specifier})`)
        continue
      }
      if (!own) continue
      if (to === 'src/modules/index.ts' || to === 'src/modules' || to === 'src/modules/index')
        violations.push(`${path}: un module importe le registre (${specifier})`)
      else if (/^src\/(site|app|scripts)(\/|$)/.test(to)) {
        // The site's own look of a module (src/modules/<m>/site/, perSite, refonte du kit K6b): its
        // pages draw with the site layer (its design system, its slots), never routes or scripts.
        if (siteLook(path) && /^src\/site(\/|$)/.test(to)) continue
        if (!designSystemImport(path, specifier, own, starterModules))
          violations.push(`${path}: un module importe la couche du site (${specifier})`)
      } else {
        const other = moduleOf(to + '/')
        if (other && other !== own && !(dependencies[own] ?? []).includes(other))
          violations.push(`${path}: dépendance non déclarée vers ${other} (${specifier})`)
      }
    }
  }
  return violations
}

const forbiddenIdentifiers = [
  'process',
  'Buffer',
  'fetch',
  'Request',
  'Response',
  'FormData',
  'File',
  'Payload',
  'PayloadRequest',
  'Stripe',
]
const hexagonLayer = (path: string) =>
  /^src\/modules\/([^/]+)\/(domain|application)\//.exec(path) as
    (RegExpExecArray & [string, string, 'domain' | 'application']) | null

/**
 * Hexagon rule for every `src/modules/<name>/{domain,application}` file: it imports only from a
 * `domain` or `application` folder (a domain file only from a `domain` folder), of its own module
 * or a declared one; never a package (but a pure one the site declares), the core or an adapter. No system clock, randomness,
 * `require` or infrastructure identifier either.
 */
export function hexagonViolations(
  files: readonly { path: string; source: string }[],
  dependencies: Record<string, readonly string[]>,
  domainPackages: readonly string[] = [],
): string[] {
  // A pure package the site declares (site.config.json, architecture.domainPackages), such as the
  // money rules it shares with its app: the package itself or a file under it, nothing beside it.
  const pure = (specifier: string) =>
    domainPackages.some((name) => specifier === name || specifier.startsWith(`${name}/`))
  const violations: string[] = []
  for (const { path, source } of files) {
    const layer = hexagonLayer(path)
    if (!layer) continue
    const [, own, kind] = layer
    const allowed = kind === 'domain' ? ['domain'] : ['domain', 'application']
    for (const specifier of specifiers(path, source)) {
      const to = target(path, specifier)
      const into = to ? hexagonLayer(to + (to.endsWith('.ts') ? '' : '/')) : null
      if (!to) {
        if (!pure(specifier)) violations.push(`${path}: import d’un paquet (${specifier})`)
      }
      // src/core/domain is the shared kernel: pure code that every module domain may import.
      else if (to.startsWith('src/core/domain/')) continue
      else if (!into || !allowed.includes(into[2]))
        violations.push(`${path}: dépendance sortante (${specifier})`)
      else if (into[1] !== own && !(dependencies[own] ?? []).includes(into[1]))
        violations.push(`${path}: dépendance non déclarée vers ${into[1]} (${specifier})`)
    }
    const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true)
    const visit = (node: ts.Node) => {
      if (
        ts.isImportEqualsDeclaration(node) ||
        (ts.isCallExpression(node) &&
          (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
            (ts.isIdentifier(node.expression) && node.expression.text === 'require')))
      )
        violations.push(`${path}: import dynamique d’infrastructure (${node.getText(file)})`)
      else if (ts.isIdentifier(node) && forbiddenIdentifiers.includes(node.text))
        violations.push(`${path}: identifiant d’infrastructure (${node.text})`)
      else if (
        ts.isNewExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'Date' &&
        !node.arguments?.length
      )
        violations.push(`${path}: heure système, injecter Clock (${node.getText(file)})`)
      else if (
        ts.isPropertyAccessExpression(node) &&
        ['Date.now', 'Math.random'].includes(node.getText(file))
      )
        violations.push(`${path}: injecter Clock ou Identifiers (${node.getText(file)})`)
      ts.forEachChild(node, visit)
    }
    visit(file)
  }
  return violations
}

/** Shared kernel rule: `src/core/domain/**` imports only other `src/core/domain/**` files. */
export function sharedKernelViolations(
  files: readonly { path: string; source: string }[],
): string[] {
  return files
    .filter(({ path }) => path.startsWith('src/core/domain/'))
    .flatMap(({ path, source }) =>
      specifiers(path, source).flatMap((specifier) => {
        const to = target(path, specifier)
        return to?.startsWith('src/core/domain/')
          ? []
          : [`${path}: le noyau partagé importe hors de src/core/domain (${specifier})`]
      }),
    )
}

/**
 * Removal rule: a file outside src/modules that imports a module is listed by exactly that module
 * (its `routes` or `files`), and imports no other module, or file listed by one, than it and its
 * declared dependencies; so scripts/remove-module.mjs deletes it with the module and leaves no
 * broken import. The registry (src/modules/index.ts) is the only exception.
 */
export function ownershipViolations(
  files: readonly { path: string; source: string }[],
  owners: Record<string, readonly string[]>,
  dependencies: Record<string, readonly string[]>,
): string[] {
  const violations: string[] = []
  const withoutExtension = (path: string) => path.replace(/\.(ts|tsx)$/, '')
  const ownerOf = new Map(
    Object.entries(owners).flatMap(([name, paths]) =>
      paths.map((owned) => [withoutExtension(owned), name] as const),
    ),
  )
  for (const { path, source } of files) {
    if (path.startsWith('src/modules/')) continue
    const owner = ownerOf.get(withoutExtension(path))
    const allowed = owner ? [owner, ...(dependencies[owner] ?? [])] : []
    for (const specifier of specifiers(path, source)) {
      const to = target(path, specifier)
      const imported = to ? (moduleOf(to + '/') ?? ownerOf.get(withoutExtension(to))) : undefined
      if (!imported || allowed.includes(imported)) continue
      violations.push(
        owner
          ? `${path}: appartient à ${owner} mais importe ${imported} (${specifier})`
          : `${path}: importe ${imported} sans figurer dans son manifeste (${specifier})`,
      )
    }
  }
  return violations
}

/** Server-only packages: in a browser bundle, they weigh down or break every page that loads it. */
export const SERVER_PACKAGES = ['payload', 'payload-totp', 'pg', '@payloadcms/db-postgres']

/**
 * The server packages a client component ('use client') loads, directly or through the files it
 * imports (6 December 2026: the admin's sign-in button reached payload-totp through admin-guard,
 * into the bundle of every admin page). Type-only imports and import() do not count; a subpath
 * such as payload/shared is the browser's own. Each finding: the client file, the chain, the package.
 */
export function serverImportsInClient(
  files: readonly { path: string; source: string }[],
  packages: readonly string[] = SERVER_PACKAGES,
): string[] {
  const byPath = new Map(files.map((file) => [file.path, file]))
  const resolve = (path: string) =>
    [path, `${path}.ts`, `${path}.tsx`, `${path}/index.ts`, `${path}/index.tsx`].find((candidate) =>
      byPath.has(candidate),
    )
  const client = (source: string) =>
    /^\s*(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/\s*)*['"]use client['"]/.test(source)
  const found: string[] = []
  for (const start of files.filter((file) => client(file.source))) {
    const seen = new Set([start.path])
    const queue: { path: string; chain: string[] }[] = [{ path: start.path, chain: [start.path] }]
    while (queue.length) {
      const { path, chain } = queue.shift() as { path: string; chain: string[] }
      const file = byPath.get(path)
      if (!file) continue
      for (const specifier of specifiers(path, file.source, { runtime: true })) {
        if (packages.includes(specifier)) {
          found.push(`${chain.join(' → ')} → ${specifier}`)
          continue
        }
        const local = target(path, specifier)
        const next = local && resolve(local)
        if (next && !seen.has(next)) {
          seen.add(next)
          queue.push({ path: next, chain: [...chain, next] })
        }
      }
    }
  }
  return found
}

interface SourceFile {
  path: string
  source: string
}

/**
 * What another module may import from a module (its public surface): `api.ts` (safe on both
 * sides), `server.ts` (the server side) and its `domain/`.
 */
const isPublic = (rest: string) =>
  rest === 'server' ||
  rest === 'api' ||
  rest === 'domain' ||
  rest.startsWith('domain/') ||
  /^(server|api)\.tsx?$/.test(rest)

/**
 * A module's ports (`application/ports`), its contract with the hexagon of the modules that
 * depend on it: open to their `domain/` and `application/` files, which the hexagon rule keeps off
 * `api.ts` and `server.ts` (an interface, a composition) and holds to declared dependencies.
 */
const isPort = (rest: string) => /^application\/ports(\.ts)?$/.test(rest)
const inHexagon = (path: string) => /^src\/modules\/[^/]+\/(domain|application)\//.test(path)

/**
 * The module boundaries (architecture review of 8 December 2026, P1): `file → target` for each
 * import of another module past its public surface (and, from its hexagon, its ports). Type-only imports count: a type ties the
 * modules as much as a value.
 */
export function deepImports(files: readonly SourceFile[]): string[] {
  const found = new Set<string>()
  for (const { path, source } of files) {
    const own = moduleOf(path)
    if (!own) continue
    for (const to of importedPaths(path, source)) {
      const other = moduleOf(to + '/')
      if (!other || other === own) continue
      const rest = to.slice(`src/modules/${other}/`.length)
      if (!isPublic(rest) && !(isPort(rest) && inHexagon(path))) found.add(`${path} → ${to}`)
    }
  }
  return [...found].sort()
}

/** Imports that load code: neither `import type` nor `{ type X }` alone. */
function loadedSpecifiers(path: string, source: string): string[] {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, false)
  const found: string[] = []
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier))
      continue
    const clause = statement.importClause
    if (clause?.phaseModifier === ts.SyntaxKind.TypeKeyword) continue
    const bindings = clause?.namedBindings
    const onlyTypes =
      clause &&
      !clause.name &&
      bindings &&
      ts.isNamedImports(bindings) &&
      bindings.elements.length > 0 &&
      bindings.elements.every((element) => element.isTypeOnly)
    if (!onlyTypes) found.push(statement.moduleSpecifier.text)
  }
  return found
}

const PAYLOAD = new Set(['payload', '@payload-config'])
const payloadLayer = (path: string) => /^src\/modules\/[^/]+\/(ui|adapters\/http)\//.test(path)

/** The interface and route files that open Payload themselves (their server.ts should). */
export function payloadInPresentation(files: readonly SourceFile[]): string[] {
  return files
    .filter(({ path }) => payloadLayer(path))
    .filter(({ path, source }) => loadedSpecifiers(path, source).some((s) => PAYLOAD.has(s)))
    .map(({ path }) => path)
    .sort()
}

const unwrap = (node: ts.Expression): ts.Expression =>
  ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node)
    ? unwrap(node.expression)
    : node
const literal = (node: ts.Expression | undefined) => {
  const value = node && unwrap(node)
  return value && (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value))
    ? value.text
    : null
}

/**
 * The tables a file names for Payload, whatever the call (find, update, delete…):
 * `collection: '<slug>'`, `collection: SLUG` with `const SLUG = '<slug>'`, and the argument of a
 * function of the file whose parameter is called `collection` (`remove('orders', …)`).
 */
function collectionLiterals(path: string, source: string): string[] {
  if (!source.includes('collection')) return []
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, false)
  const constants = new Map<string, string>()
  const helpers = new Map<string, number>()
  const values: ts.Expression[] = []
  const calls: ts.CallExpression[] = []
  const parametersOf = (node: ts.Node) =>
    ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node)
      ? node.parameters
      : null
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const text = literal(node.initializer)
      if (text !== null) constants.set(node.name.text, text)
      const parameters = parametersOf(node.initializer)
      const at = parameters?.findIndex(
        (p) => ts.isIdentifier(p.name) && p.name.text === 'collection',
      )
      if (at !== undefined && at >= 0) helpers.set(node.name.text, at)
    }
    if (ts.isFunctionDeclaration(node) && node.name) {
      const at = node.parameters.findIndex(
        (p) => ts.isIdentifier(p.name) && p.name.text === 'collection',
      )
      if (at >= 0) helpers.set(node.name.text, at)
    }
    if (
      ts.isPropertyAssignment(node) &&
      (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) &&
      node.name.text === 'collection'
    )
      values.push(node.initializer)
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) calls.push(node)
    ts.forEachChild(node, visit)
  }
  visit(file)
  const found: string[] = []
  for (const value of values) {
    const inner = unwrap(value)
    const text = literal(inner) ?? (ts.isIdentifier(inner) ? constants.get(inner.text) : undefined)
    if (text) found.push(text)
  }
  for (const call of calls) {
    const at = helpers.get((call.expression as ts.Identifier).text)
    const text = at === undefined ? null : literal(call.arguments[at])
    if (text) found.push(text)
  }
  return found
}

/** `file → table (owner)` for each table of another module: a table is read by its own module. */
export function foreignTables(
  files: readonly SourceFile[],
  owners: Readonly<Record<string, string>>,
): string[] {
  const found = new Set<string>()
  for (const { path, source } of files) {
    const own = moduleOf(path)
    if (!own) continue
    for (const slug of collectionLiterals(path, source)) {
      const owner = owners[slug]
      if (owner && owner !== own) found.add(`${path} → ${slug} (${owner})`)
    }
  }
  return [...found].sort()
}

/**
 * The ratchet: what is new against the frozen list (refused) and what is gone (the list must
 * shrink), for any list of findings.
 */
export function ratchet(
  current: readonly string[],
  frozen: readonly string[],
): { added: string[]; gone: string[] } {
  const now = new Set(current)
  const before = new Set(frozen)
  return {
    added: current.filter((entry) => !before.has(entry)),
    gone: frozen.filter((entry) => !now.has(entry)),
  }
}

/**
 * The files allowed to send an email at once, each for its reason; every other email is a
 * notification (`notify` of the notifications module), whose email channel is the send queue.
 */
export const DIRECT_SENDS: Readonly<Record<string, string>> = {
  'src/core/email/smtp.ts': 'le transport lui-même',
  'src/core/email/send.ts': 'le seul expéditeur du site (CPT-043)',
  'src/modules/notifications/adapters/email/smtp-sender.ts': 'la sortie de la file d’envoi',
  'src/modules/accounts/adapters/email/account-emails.ts':
    'codes et liens de connexion : jamais gardés en clair dans une file',
  'src/core/email/auth-email.ts':
    'emails de l’administration (Payload) : mots de passe, jamais gardés dans une file',
  'src/core/admin/password-links.ts':
    'liens de mot de passe et remise à zéro de la double authentification : jamais gardés',
  'src/scripts/send-test-email-ci.ts':
    'l’email de contrôle de la CI vérifie le serveur SMTP lui-même',
}

/**
 * The files that send an email at once (`smtpTransport(`, `sendEmailNow(`, `.sendEmail(`, or
 * nodemailer itself),
 * outside DIRECT_SENDS and the site's own exceptions: each is an email lost when the mail server
 * refuses.
 */
export function directSends(
  files: readonly { path: string; source: string }[],
  /** The site's own exceptions, each with its reason (`envoisPermis` of architecture-ecarts.json). */
  allowed: Readonly<Record<string, string>> = {},
): string[] {
  return files
    .filter(
      ({ path, source }) =>
        !(normalize(path) in DIRECT_SENDS) &&
        !(normalize(path) in allowed) &&
        (/\bsmtpTransport\s*\(/.test(source) ||
          /\bsendEmailNow\s*\(/.test(source) ||
          /\.sendEmail\s*\(/.test(source) ||
          /from\s+['"]nodemailer['"]/.test(source)),
    )
    .map(({ path }) => normalize(path))
    .sort()
}

/** The files allowed to name the email queue's table, each for its reason. */
export const QUEUE_TABLE_READERS: Readonly<Record<string, string>> = {
  'src/payload-types.ts': 'les types générés de Payload nomment toutes les collections',
  'src/core/payload/purge-test-data.ts':
    'la purge des données de test avant l’ouverture vide la table entière',
}

/**
 * The files that reach the email queue of the notifications module without `notify`: its table
 * (`email-sends`), or its insides (application, adapters, domain). Only `notify` chooses channels
 * and reads the person's preferences.
 */
export function queueBypasses(files: readonly { path: string; source: string }[]): string[] {
  return files
    .filter(
      ({ path, source }) =>
        !normalize(path).startsWith('src/modules/notifications/') &&
        !(normalize(path) in QUEUE_TABLE_READERS) &&
        (/['"]email-sends['"]/.test(source) ||
          /['"][^'"]*notifications\/(application|adapters|domain)\/[^'"]*['"]/.test(source)),
    )
    .map(({ path }) => normalize(path))
    .sort()
}

/**
 * Who talks to the sign-in library itself (connexion pour 5 ans, doc 71): outside the accounts
 * module on the site, and outside `mobile/src/core/` in the app, nothing imports `better-auth` or
 * `@better-auth/…`, calls `getAuth()` or uses the app's `authClient`. Every other piece goes
 * through the doors (`accounts/server.ts`: accountById, signedInAccount, stepUp…; `core/auth.ts`:
 * useAccount…), so that changing the library one day changes those two places only.
 */
export function authLeaks(files: readonly { path: string; source: string }[]): string[] {
  const library = (specifier: string) =>
    specifier === 'better-auth' ||
    specifier.startsWith('better-auth/') ||
    specifier.startsWith('@better-auth/')
  return files
    .filter(({ path, source }) => {
      const file = normalize(path)
      if (file.startsWith('src/')) {
        if (file.startsWith('src/modules/accounts/')) return false
        return specifiers(file, source).some(library) || /\bgetAuth\s*\(/.test(source)
      }
      if (file.startsWith('mobile/src/')) {
        if (file.startsWith('mobile/src/core/')) return false
        return specifiers(file, source).some(library) || /\bauthClient\b/.test(source)
      }
      return false
    })
    .map(({ path }) => normalize(path))
    .sort()
}
