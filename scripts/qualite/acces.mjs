#!/usr/bin/env node
/**
 * The inventory of the routes and Payload collections with their access control (nœud
 * inventaire-routes-acces). Deterministic: the TypeScript of the code, no request sent.
 *
 *   node scripts/qualite/acces.mjs                       the whole inventory; a route without a
 *                                                         control fails (the pre-lot, the audits)
 *   … --avant <previous acces.json>                       what appeared or changed since the
 *                                                         previous release: the security audit
 *                                                         reads only that
 *   … --racine <folder>, --json <path>
 *
 * A route (src/app/**\/route.ts, each method it exports, followed through its re-exports) is
 * controlled when its handler reaches, through the functions it calls (same file or imported, a
 * few levels down), one of the CONTROLS: a session read, a webhook's signature, a secret compared
 * in constant time. A route whose control the inventory cannot see (a method of an injected
 * service, a cookie checked by a use case) or that is open on purpose says what controls it: the
 * kit's in KIT_DECLARED, the site's in `acces-routes.json` (its own file):
 * { "declarees": { "GET /api/oeuvres/[id]/photo": "why" } }. A collection's `access` is listed as written; a
 * collection without one falls back to Payload's default (signed-in admin users only).
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { absent, enterRoot, option, writeMeasure } from './outils.mjs'

/** What counts as a control, by kind: names a handler reaches (calls or member calls). */
export const CONTROLS = {
  session: ['readSession', 'signedInAccount', 'getSession', 'signedIn', 'authUserIdOf', 'auth'],
  signature: ['constructEvent', 'constructEventAsync', 'verifyWebhook', 'verifySignature'],
  secret: ['timingSafeEqual'],
}
/**
 * Functions that read a session without requiring one: not followed (the maintenance lets an
 * administrator through, every visitor's request asks it).
 */
export const NOT_A_CONTROL = ['maintenanceState', 'maintenanceResponse']
const PAYLOAD =
  'API de Payload : chaque collection garde son propre accès (inventaire des collections)'
/**
 * The kit's routes without a guard the inventory can see, each with what controls it. A site adds
 * its own in acces-routes.json; a route missing from a site (module removed) is simply absent.
 */
export const KIT_DECLARED = {
  'GET /api/health': 'sonde de santé du déploiement, ne dit rien du site',
  'GET /api/ready': 'sonde de disponibilité du déploiement',
  'POST /api/envois/sonde-du-kit':
    'sonde des routes lues en flux du kit : 404 hors de ses tests (KIT_UPLOAD_PROBE=1), ne lit ni n’écrit rien',
  'POST /api/csp-report':
    'rapports de la politique de contenu envoyés par les navigateurs, taille bornée',
  'GET /api/auth/[...all]': 'better-auth : il garde lui-même ses sessions et ses codes',
  'POST /api/auth/[...all]': 'better-auth : il garde lui-même ses sessions et ses codes',
  'POST /api/commerce/access':
    'demande d’accès à une commande par email : code envoyé, limite de débit',
  'POST /api/commerce/retry':
    'cookie de la commande vérifié par payments.retry, même origine, limite de débit',
  'POST /api/commerce/simulate':
    'paiement simulé : mode simulé local seulement, cookie de la commande',
  'POST /api/commerce/webhook':
    'signature Stripe vérifiée par payments.handleWebhook, une fois par événement',
  'POST /api/addresses': 'suggestions d’adresses pendant la commande, limite de débit',
  'POST /api/addresses/details': 'détail d’une adresse suggérée, limite de débit',
  ...Object.fromEntries(
    ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'].map((method) => [
      `${method} /api/[...slug]`,
      PAYLOAD,
    ]),
  ),
}
export const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']
const DEPTH = 6

/** A route file's URL: the folders under src/app, groups `(x)` left out. */
export function urlOf(path) {
  const parts = relative('src/app', dirname(path))
    .split(/[\\/]/)
    .filter((part) => part && !/^\(.*\)$/.test(part))
  return `/${parts.join('/')}`
}

/** The control a set of reached names gives, or null. */
export function controlOf(reached) {
  for (const [kind, names] of Object.entries(CONTROLS))
    if (names.some((name) => reached.has(name))) return kind
  return null
}

function walk(folder, test, out = []) {
  if (!existsSync(folder)) return out
  for (const name of readdirSync(folder)) {
    const path = join(folder, name)
    if (name === 'node_modules') continue
    if (statSync(path).isDirectory()) walk(path, test, out)
    else if (test(path)) out.push(path)
  }
  return out
}

/** The code reader: parses files once, follows imports and re-exports, collects what a function reaches. */
const isFile = (path) => existsSync(path) && statSync(path).isFile()

export function reader(
  ts,
  readText = (path) => (isFile(path) ? readFileSync(path, 'utf8') : undefined),
) {
  const files = new Map()
  const resolveFile = (from, specifier) => {
    let base
    if (specifier.startsWith('@/')) base = join('src', specifier.slice(2))
    else if (specifier === '@payload-config') base = 'src/payload.config'
    else if (specifier.startsWith('.')) base = join(dirname(from), specifier)
    else return null
    for (const candidate of [
      base,
      `${base}.ts`,
      `${base}.tsx`,
      join(base, 'index.ts'),
      join(base, 'index.tsx'),
    ])
      if (readText(candidate) !== undefined) return candidate
    return null
  }
  const parse = (path) => {
    if (files.has(path)) return files.get(path)
    const text = readText(path)
    if (text === undefined) return null
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true)
    const functions = new Map()
    const imports = new Map()
    const reexports = new Map()
    for (const node of source.statements) {
      if (ts.isFunctionDeclaration(node) && node.name) functions.set(node.name.text, node)
      if (ts.isVariableStatement(node))
        for (const decl of node.declarationList.declarations)
          if (ts.isIdentifier(decl.name) && decl.initializer)
            functions.set(decl.name.text, decl.initializer)
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
        const target = resolveFile(path, node.moduleSpecifier.text)
        const named = node.importClause?.namedBindings
        if (target && named && ts.isNamedImports(named))
          for (const element of named.elements)
            imports.set(element.name.text, {
              file: target,
              name: (element.propertyName ?? element.name).text,
            })
      }
      if (
        ts.isExportDeclaration(node) &&
        node.moduleSpecifier &&
        ts.isStringLiteral(node.moduleSpecifier)
      ) {
        const target = resolveFile(path, node.moduleSpecifier.text)
        if (target && node.exportClause && ts.isNamedExports(node.exportClause))
          for (const element of node.exportClause.elements)
            reexports.set(element.name.text, {
              file: target,
              name: (element.propertyName ?? element.name).text,
            })
      }
    }
    const parsed = { path, source, functions, imports, reexports }
    files.set(path, parsed)
    return parsed
  }
  /** The file and node that define an exported name (re-exports followed). */
  const definition = (path, name, seen = new Set()) => {
    const file = parse(path)
    if (!file || seen.has(`${path}#${name}`)) return null
    seen.add(`${path}#${name}`)
    if (file.functions.has(name)) return { file, node: file.functions.get(name) }
    const next = file.reexports.get(name) ?? file.imports.get(name)
    return next ? definition(next.file, next.name, seen) : null
  }
  /** Every name a function reaches, a few calls down. */
  const reach = (file, node, depth = DEPTH, names = new Set(), seen = new Set()) => {
    const key = `${file.path}#${node.pos}`
    if (seen.has(key)) return names
    seen.add(key)
    const visit = (child) => {
      if (ts.isCallExpression(child)) {
        const callee = child.expression
        const name = ts.isIdentifier(callee)
          ? callee.text
          : ts.isPropertyAccessExpression(callee)
            ? callee.name.text
            : null
        if (name) {
          if (!NOT_A_CONTROL.includes(name)) names.add(name)
          if (depth > 0 && ts.isIdentifier(callee) && !NOT_A_CONTROL.includes(name)) {
            const local = file.functions.get(name)
            const target = local
              ? { file, node: local }
              : file.imports.has(name)
                ? definition(file.imports.get(name).file, file.imports.get(name).name)
                : null
            if (target) reach(target.file, target.node, depth - 1, names, seen)
          }
        }
      }
      // A handler passed by name (forArtist(request, handle)) counts as reached too.
      if (
        ts.isIdentifier(child) &&
        depth > 0 &&
        file.functions.has(child.text) &&
        child.parent &&
        ts.isCallExpression(child.parent) &&
        child.parent.arguments.includes(child)
      )
        reach(file, file.functions.get(child.text), depth - 1, names, seen)
      ts.forEachChild(child, visit)
    }
    visit(node)
    return names
  }
  return { parse, definition, reach }
}

/** The routes: URL, method, handler, control. */
export function routes(ts, root = '.') {
  const read = reader(ts)
  const out = []
  for (const path of walk(join(root, 'src/app'), (p) => /[\\/]route\.tsx?$/.test(p))
    .map((p) => relative(root, p))
    .sort()) {
    const file = read.parse(path)
    if (!file) continue
    const exported = new Set([
      ...[...file.functions.keys()].filter((name) => METHODS.includes(name)),
      ...[...file.reexports.keys()].filter((name) => METHODS.includes(name)),
    ])
    for (const method of METHODS.filter((m) => exported.has(m))) {
      const found = read.definition(path, method)
      const reached = found ? read.reach(found.file, found.node) : new Set()
      out.push({
        route: `${method} ${urlOf(path)}`,
        fichier: path,
        gestionnaire: found ? `${found.file.path}` : null,
        controle: controlOf(reached),
      })
    }
  }
  return out
}

/** Each Payload collection's `access`, as written (slug from the config's `slug:`). */
export function collections(ts, root = '.') {
  const out = []
  for (const path of walk(
    join(root, 'src'),
    (p) => /\.tsx?$/.test(p) && !p.includes('/migrations/'),
  ).sort()) {
    const text = readFileSync(path, 'utf8')
    if (!/CollectionConfig/.test(text)) continue
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true)
    const visit = (node) => {
      if (ts.isObjectLiteralExpression(node)) {
        const prop = (name) =>
          node.properties.find(
            (p) => ts.isPropertyAssignment(p) && p.name && p.name.getText(source) === name,
          )
        const slug = prop('slug')
        if (
          slug &&
          ts.isPropertyAssignment(slug) &&
          ts.isStringLiteral(slug.initializer) &&
          (prop('fields') || prop('access'))
        ) {
          const access = prop('access')
          const rules = {}
          if (
            access &&
            ts.isPropertyAssignment(access) &&
            ts.isObjectLiteralExpression(access.initializer)
          )
            for (const p of access.initializer.properties)
              if (p.name)
                rules[p.name.getText(source)] = (
                  ts.isPropertyAssignment(p) ? p.initializer.getText(source) : p.getText(source)
                )
                  .replace(/\s+/g, ' ')
                  .slice(0, 120)
          out.push({
            collection: slug.initializer.text,
            fichier: relative(root, path),
            acces: access ? rules : 'défaut de Payload (administrateurs connectés)',
            public: Object.entries(rules)
              .filter(([, rule]) => /^\(\)\s*=>\s*true$|^true$/.test(rule))
              .map(([k]) => k),
          })
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  return out
}

/**
 * @typedef {{ route?: string, collection?: string, [key: string]: unknown }} Entry
 */

/**
 * What appeared or changed since a previous inventory (routes by name, collections by slug).
 * @param {Entry[]} now @param {Entry[]} before
 * @returns {(Entry & { changement: 'nouvelle' | 'modifiée' })[]}
 */
export function changes(now, before) {
  /** @param {Entry} entry */
  const key = (entry) => entry.route ?? entry.collection
  const old = new Map(
    before.map((entry) => [
      key(entry),
      JSON.stringify({ ...entry, fichier: undefined, gestionnaire: undefined }),
    ]),
  )
  return now
    .filter(
      (entry) =>
        old.get(key(entry)) !==
        JSON.stringify({ ...entry, fichier: undefined, gestionnaire: undefined }),
    )
    .map((entry) => ({ ...entry, changement: old.has(key(entry)) ? 'modifiée' : 'nouvelle' }))
}

// The command line, run by the proofs in a child process.
/* node:coverage disable */
function main(argv) {
  const root = enterRoot(argv)
  let ts
  try {
    ts = createRequire(join(root, 'package.json'))('typescript')
  } catch {
    return absent('typescript', 'inventaire des routes ; pnpm install', argv)
  }
  const own = existsSync('acces-routes.json')
    ? (JSON.parse(readFileSync('acces-routes.json', 'utf8')).declarees ?? {})
    : {}
  const open = { ...KIT_DECLARED, ...own }
  const all = routes(ts).map((r) =>
    r.controle ? r : { ...r, controle: open[r.route] ? 'déclarée' : null, raison: open[r.route] },
  )
  const missing = all.filter((r) => r.controle === null)
  const stale = Object.keys(own).filter((route) => !all.some((r) => r.route === route))
  const unexplained = Object.entries(own)
    .filter(([, why]) => typeof why !== 'string' || !why.trim())
    .map(([route]) => route)
  const cols = collections(ts)
  const previous = option(argv, '--avant')
  const before =
    previous && existsSync(previous)
      ? (JSON.parse(readFileSync(previous, 'utf8')).constats ?? [])
      : null
  const inventory = [...all, ...cols]
  const changed = before ? changes(inventory, before) : []
  const ok = missing.length === 0 && stale.length === 0 && unexplained.length === 0
  const count = (kind) => all.filter((r) => r.controle === kind).length
  writeMeasure(option(argv, '--json'), {
    outil: 'acces',
    ok,
    chiffres: {
      routes: all.length,
      session: count('session'),
      signature: count('signature'),
      secret: count('secret'),
      declarees: count('déclarée'),
      sans_controle: missing.length,
      collections: cols.length,
      collections_lecture_publique: cols.filter((c) => c.public.includes('read')).length,
      ...(before ? { nouveautes: changed.length } : {}),
    },
    constats: inventory,
    ...(before ? { nouveautes: changed } : {}),
  })
  for (const route of missing)
    console.error(`✗ ${route.route} (${route.fichier}) : aucun contrôle d'accès trouvé`)
  for (const route of stale) console.error(`✗ acces-routes.json : ${route} n'existe plus`)
  for (const route of unexplained) console.error(`✗ acces-routes.json : ${route} sans raison`)
  for (const entry of changed)
    console.log(`! ${entry.changement} : ${entry.route ?? `collection ${entry.collection}`}`)
  if (!ok) {
    console.error(
      `\nUne route sans contrôle : passer par une garde (session, signature) ou déclarer dans acces-routes.json ce qui la contrôle (ou pourquoi elle est ouverte).`,
    )
    return 1
  }
  console.log(
    `Accès : ${all.length} routes (${count('session')} par session, ${count('signature')} par signature, ${count('secret')} par secret, ${count('déclarée')} déclarées avec leur raison), ${cols.length} collections.`,
  )
  return 0
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  process.exit(main(process.argv.slice(2)))
/* node:coverage enable */
