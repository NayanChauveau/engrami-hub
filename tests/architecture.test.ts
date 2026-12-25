import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { test } from 'node:test'
import ts from 'typescript'
import { resolveModules } from '../src/core/modules/resolve'
import { parseSite, site } from '../src/core/site'
import { modules } from '../src/modules'
import {
  importCycles,
  serverImportsInClient,
  hexagonViolations,
  importViolations,
  ownershipViolations,
  sharedKernelViolations,
  sourceFiles,
} from './support/architecture'

// A site that removed modules (scripts/remove-module.mjs) keeps the dependencies of the others; a
// site's own modules (not from the starter) are left out of this check.
const starterDependencies: Record<string, readonly string[]> = {
  accounts: [],
  orders: [],
  'payments-stripe': ['orders'],
  notifications: [],
}
void test('a deliberate bad import is reported', () => {
  const dependencies = { orders: [], catalog: ['orders'] }
  const violations = importViolations(
    [
      { path: 'src/core/x.ts', source: "import '../modules/orders/a'" },
      { path: 'src/modules/orders/a.ts', source: "import type { D } from '../catalog/d'" },
      {
        path: 'src/modules/catalog/d.ts',
        source: "export * from '@/modules/orders/a'\nconst s = import('@/site/messages')",
      },
    ],
    dependencies,
  )
  assert.equal(violations.length, 3, violations.join('\n'))
  // A slot is the site layer: the core and the modules never import one, a route does.
  const slots = importViolations(
    [
      {
        path: 'src/core/ui/x.tsx',
        source: "import { MaintenancePage } from '@slot/MaintenancePage'",
      },
      {
        path: 'src/modules/orders/b.tsx',
        source: "import { AccountFrame } from '@slot/AccountFrame'",
      },
      {
        path: 'src/app/(frontend)/x/page.tsx',
        source: "import { sitePages } from '@slot/sitemap'",
      },
    ],
    dependencies,
  )
  assert.equal(slots.length, 2, slots.join('\n'))
  assert.ok(
    violations.every((line) => /^src\/\S+: .+ \(.+\)$/.test(line)),
    violations.join('\n'),
  )
})

void test('the site design system: a site module’s presentation only, and only by @ds', () => {
  const violations = importViolations(
    [
      // Allowed: the presentation of a site's own module, through the alias.
      { path: 'src/modules/sales/ui/PayPage.tsx', source: "import { Button } from '@ds/Button'" },
      // Refused: its other layers, the site layer by its path, a starter module, the core.
      { path: 'src/modules/sales/application/x.ts', source: "import '@ds/Button'" },
      { path: 'src/modules/sales/ui/y.tsx', source: "import '@/site/ui/Button'" },
      { path: 'src/modules/orders/ui/z.tsx', source: "import { Button } from '@ds/Button'" },
      { path: 'src/core/ui/w.tsx', source: "import { Button } from '@ds/Button'" },
    ],
    { sales: [], orders: [] },
    { starterModules: ['orders'] },
  )
  assert.equal(violations.length, 4, violations.join('\n'))
  assert.ok(!violations.some((line) => line.startsWith('src/modules/sales/ui/PayPage.tsx')))
})

void test('a module’s site folder is the site’s look of it: it reads the site layer, nothing more', () => {
  const violations = importViolations(
    [
      // Allowed: the site's pages of a starter module draw with the site's slots and design system.
      {
        path: 'src/modules/accounts/site/AccountPage.tsx',
        source: "import '@/site/slots/AccountSections'",
      },
      {
        path: 'src/modules/accounts/site/SignInForm.tsx',
        source: "import { Button } from '@ds/Button'",
      },
      // Refused: the module's other layers, and routes or scripts from its site folder.
      {
        path: 'src/modules/accounts/ui/use-account.ts',
        source: "import '@/site/slots/AccountSections'",
      },
      {
        path: 'src/modules/accounts/site/x.tsx',
        source: "import '@/app/(frontend)/[locale]/layout'",
      },
    ],
    { accounts: [] },
    { starterModules: ['accounts'] },
  )
  assert.equal(violations.length, 2, violations.join('\n'))
  assert.ok(
    violations.every((line) => !line.startsWith('src/modules/accounts/site/AccountPage.tsx')),
  )
  assert.ok(
    violations.every((line) => !line.startsWith('src/modules/accounts/site/SignInForm.tsx')),
  )
})

void test('the tree respects the layers', async () => {
  const resolved = resolveModules(modules)
  assert.deepEqual(
    importViolations(await sourceFiles('src'), resolved.dependencies, {
      starterModules: Object.keys(starterDependencies),
    }),
    [],
  )
})

void test('a deliberate break of the hexagon is reported', () => {
  const dependencies = { orders: [], catalog: ['orders'] }
  const violations = hexagonViolations(
    [
      { path: 'src/modules/orders/domain/a.ts', source: "import '../application/ports'" },
      { path: 'src/modules/orders/application/b.ts', source: "import ts from 'typescript'" },
      { path: 'src/modules/orders/application/c.ts', source: "import '@/core/site'" },
      { path: 'src/modules/orders/application/d.ts', source: "import '../infrastructure/db'" },
      { path: 'src/modules/catalog/application/e.ts', source: "import '../../orders/payload/x'" },
      { path: 'src/modules/orders/application/f.ts', source: "import '../../catalog/domain/y'" },
      { path: 'src/modules/orders/application/g.ts', source: 'const now = new Date()' },
      { path: 'src/modules/orders/application/h.ts', source: 'const id = Math.random()' },
      { path: 'src/modules/orders/application/i.ts', source: 'const env = process.env' },
      { path: 'src/modules/orders/application/j.ts', source: "const x = require('pg')" },
      { path: 'src/modules/orders/application/k.ts', source: "const m = import('./ports')" },
      {
        path: 'src/modules/catalog/application/ok.ts',
        source:
          "import '../../orders/application/ports'\nimport '../domain/z'\nconst d = new Date(0)",
      },
      { path: 'src/modules/orders/payload/ok.ts', source: "import { Stripe } from 'stripe'" },
    ],
    dependencies,
  )
  assert.equal(violations.length, 11, violations.join('\n'))
  const kernel = hexagonViolations(
    [
      { path: 'src/modules/orders/domain/k.ts', source: "import '@/core/domain/x'" },
      { path: 'src/modules/orders/application/k.ts', source: "import '../../../core/domain/x'" },
      { path: 'src/modules/orders/domain/s.ts', source: "import '@/core/site'" },
    ],
    dependencies,
  )
  assert.equal(kernel.length, 1, kernel.join('\n'))
  assert.match(kernel[0] ?? '', /s\.ts.*@\/core\/site/)
})

void test('a pure package the site declares may be read by the domains, no other package', () => {
  const pure = hexagonViolations(
    [
      {
        path: 'src/modules/orders/domain/m.ts',
        source: "import { rate } from '@site/shared/money'",
      },
      { path: 'src/modules/orders/domain/n.ts', source: "import '@site/shared/money/deep'" },
      { path: 'src/modules/orders/domain/o.ts', source: "import '@site/shared'" },
      { path: 'src/modules/orders/domain/p.ts', source: "import '@site/shared/moneyish'" },
    ],
    { orders: [] },
    ['@site/shared/money'],
  )
  assert.deepEqual(pure, [
    'src/modules/orders/domain/o.ts: import d’un paquet (@site/shared)',
    'src/modules/orders/domain/p.ts: import d’un paquet (@site/shared/moneyish)',
  ])
})

void test('no import cycle: files that load one another at run time', async () => {
  const cycles = importCycles([
    { path: 'src/a.ts', source: "import { b } from './b'" },
    { path: 'src/b.ts', source: "import { c } from '@/c'" },
    { path: 'src/c/index.ts', source: "export { a } from '../a'" },
    { path: 'src/d.ts', source: "import type { E } from './e'" },
    { path: 'src/e.tsx', source: "import { d } from './d'" },
    { path: 'src/f.ts', source: "import './f'" },
    { path: 'src/g.ts', source: "import './h'" },
    // import() loads when called: the way to break a cycle on purpose.
    { path: 'src/h.ts', source: "const later = () => import('./g')" },
  ])
  assert.deepEqual(cycles, [['src/a.ts', 'src/b.ts', 'src/c/index.ts'], ['src/f.ts']])
  // A ratchet at zero (6 December 2026: none in the kit, none in the first site's code nor its app).
  assert.deepEqual(importCycles(await sourceFiles('src')), [])
})

void test('no server package in a client component, even through the files it imports', async () => {
  assert.deepEqual(
    serverImportsInClient([
      {
        path: 'src/a.tsx',
        source: "'use client'\nimport { g } from './guard'\nimport 'payload/shared'",
      },
      { path: 'src/guard.ts', source: "import { totp } from 'payload-totp'\nexport const g = 1" },
      { path: 'src/b.tsx', source: "'use client'\nimport type { Config } from 'payload'" },
      { path: 'src/c.ts', source: "import { getPayload } from 'payload'" },
    ]),
    ['src/a.tsx → src/guard.ts → payload-totp'],
  )
  assert.deepEqual(serverImportsInClient(await sourceFiles('src')), [])
})

void test('the shared kernel src/core/domain imports only itself', async () => {
  assert.equal(
    sharedKernelViolations([
      { path: 'src/core/domain/a.ts', source: "import './b'\nimport '@/core/domain/c'" },
      { path: 'src/core/domain/d.ts', source: "import { z } from 'zod'" },
      { path: 'src/core/domain/e.ts', source: "import '@/core/site'" },
    ]).length,
    2,
  )
  assert.deepEqual(sharedKernelViolations(await sourceFiles('src/core/domain')), [])
})

void test('domain and application layers of every module point strictly inward', async () => {
  const resolved = resolveModules(modules)
  assert.deepEqual(
    hexagonViolations(
      await sourceFiles('src/modules'),
      resolved.dependencies,
      site.architecture?.domainPackages ?? [],
    ),
    [],
  )
})

void test('every module folder is registered and every owned route or file exists', async () => {
  const resolved = resolveModules(modules)
  const folders = (await readdir('src/modules', { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
  assert.deepEqual(folders, [...resolved.names].sort())
  for (const file of Object.values(resolved.routes).flat()) assert.ok(existsSync(file), file)
  for (const file of modules.flatMap((entry) => entry.files ?? []))
    assert.ok(existsSync(file), file)
})

void test('a deliberate import of a module from a file it does not own is reported', () => {
  const owners = {
    orders: ['tests/orders.test.ts', 'src/scripts/previews.ts'],
    payments: ['tests/payments.test.ts'],
  }
  const dependencies = { orders: [], payments: ['orders'], addresses: [] }
  const violations = ownershipViolations(
    [
      { path: 'src/site/home.ts', source: "import '@/modules/orders/messages'" },
      { path: 'tests/orders.test.ts', source: "import '../src/modules/addresses/x'" },
      { path: 'tests/payments.test.ts', source: "import '../src/modules/orders/x'" },
      { path: 'tests/orders.test.ts', source: "import '../src/modules/orders/x'" },
      { path: 'tests/registry.test.ts', source: "import { modules } from '../src/modules'" },
      { path: 'src/modules/orders/a.ts', source: "import '../addresses/x'" },
      { path: 'src/scripts/send.ts', source: "import { previews } from './previews'" },
    ],
    owners,
    dependencies,
  )
  assert.equal(violations.length, 3, violations.join('\n'))
})

void test('a file outside src/modules that imports a module is listed by that module', async () => {
  const resolved = resolveModules(modules)
  const owners = Object.fromEntries(
    modules.map((entry) => [entry.name, [...(entry.routes ?? []), ...(entry.files ?? [])]]),
  )
  const files = [...(await sourceFiles('src')), ...(await sourceFiles('tests'))]
  assert.deepEqual(ownershipViolations(files, owners, resolved.dependencies), [])
})

void test('the old shared folders are gone', () => {
  for (const folder of [
    'src/lib',
    'src/access',
    'src/admin',
    'src/collections',
    'src/globals',
    'src/fields',
    'src/i18n',
    'src/contracts',
    'src/components',
  ])
    assert.ok(!existsSync(folder), folder)
})

// One behaviour library under shadcn (5 December 2026): Base UI. Radix came back once through
// `shadcn add` with the radix-nova style; components.json, the dependencies and every import say no.
void test('shadcn sits on Base UI only: no Radix in the config, the dependencies or the sources', async () => {
  const config = JSON.parse(await readFile('components.json', 'utf8')) as { style: string }
  assert.ok(config.style.startsWith('base-'), `components.json style ${config.style}`)
  const manifest = JSON.parse(await readFile('package.json', 'utf8')) as Record<
    string,
    Record<string, string> | undefined
  >
  const declared = [
    ...Object.keys(manifest['dependencies'] ?? {}),
    ...Object.keys(manifest['devDependencies'] ?? {}),
  ]
  assert.deepEqual(
    declared.filter((name) => name === 'radix-ui' || name.startsWith('@radix-ui/')),
    [],
  )
  const radix = /from\s+['"](radix-ui|@radix-ui\/[^'"]+)['"]/
  const offenders = (await sourceFiles('src'))
    .filter(({ source }) => radix.test(source))
    .map(({ path }) => path)
  assert.deepEqual(offenders, [])
})

void test('the registry lists its modules with their declared dependencies', () => {
  const resolved = resolveModules(modules).dependencies
  const dependencies = Object.fromEntries(
    Object.entries(resolved).filter(([name]) => name in starterDependencies),
  )
  assert.deepEqual(
    dependencies,
    Object.fromEntries(
      Object.entries(starterDependencies).filter(([name]) => name in dependencies),
    ),
  )
})

// The core's own routes, by folder: the probe of the routes read as a stream (core/http/upload-probe).
const coreRoutes = ['csp-report/', 'health/', 'ready/', 'envois/sonde-du-kit/']
void test('route files under src/app/(frontend)/api only re-export module handlers', async () => {
  const resolved = resolveModules(modules)
  const files = (await readdir('src/app/(frontend)/api', { recursive: true }))
    .filter((file) => file.endsWith('route.ts'))
    .filter((file) => !coreRoutes.some((folder) => file.startsWith(folder)))
    .map((file) => `src/app/(frontend)/api/${file}`)
  // The folder holds exactly the routes the modules declare there: none when no module has one
  // (notifications alone, a bare site), and a folder read wrong is caught.
  const declared = Object.values(resolved.routes)
    .flat()
    .filter((file) => file.startsWith('src/app/(frontend)/api/'))
  assert.deepEqual([...files].sort(), [...declared].sort())
  for (const file of files) {
    const source = ts.createSourceFile(file, await readFile(file, 'utf8'), ts.ScriptTarget.Latest)
    const owners = new Set<string>()
    for (const statement of source.statements) {
      if (
        ts.isExportDeclaration(statement) &&
        statement.moduleSpecifier &&
        ts.isStringLiteral(statement.moduleSpecifier)
      ) {
        const owner = /^@\/modules\/([^/]+)\//.exec(statement.moduleSpecifier.text)?.[1]
        assert.ok(owner, `${file}: re-exports ${statement.moduleSpecifier.text}`)
        owners.add(owner)
        continue
      }
      const literalConfig =
        ts.isVariableStatement(statement) &&
        statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) &&
        statement.declarationList.declarations.every(
          (declaration) =>
            declaration.initializer &&
            (ts.isStringLiteral(declaration.initializer) ||
              ts.isNumericLiteral(declaration.initializer)),
        )
      assert.ok(literalConfig, `${file}: holds logic instead of re-exporting a module handler`)
    }
    assert.equal(owners.size, 1, `${file}: one owning module`)
    const [owner] = [...owners]
    assert.ok(
      (resolved.routes[owner ?? ''] ?? []).includes(file),
      `${file}: not listed in the routes of ${owner ?? '?'}`,
    )
  }
})

void test(
  'removing a module that no other module needs leaves a registry that still resolves',
  { skip: modules.length === 0 && 'aucun module' },
  () => {
    const needed = new Set(modules.flatMap((entry) => entry.dependsOn))
    const leaves = modules.filter((entry) => !needed.has(entry.name))
    assert.ok(leaves.length > 0)
    for (const leaf of leaves)
      assert.doesNotThrow(
        () => resolveModules(modules.filter((entry) => entry !== leaf)),
        leaf.name,
      )
  },
)

void test('no rendering in the business layers: domain and application hold no HTML', async () => {
  // Presentation (markup, inline styles, a site's colours) belongs to adapters: the order emails
  // are a document built by the application and rendered by adapters/email.
  const markup = /<(table|tr|td|p|a|div|span|br|img)\b|style="/
  const offenders = (await sourceFiles('src/modules'))
    .filter(({ path }) => /^src\/modules\/[^/]+\/(domain|application)\//.test(path))
    .filter(({ source }) => markup.test(source))
    .map(({ path }) => path)
  assert.deepEqual(offenders, [])
})

void test('site.config.json names the pure packages of the domains as package paths only', () => {
  const raw = JSON.parse(readFileSync('site.config.json', 'utf8')) as Record<string, unknown>
  const declared = { domainPackages: ['@site/shared/money', 'money-rules'] }
  assert.deepEqual(parseSite({ ...raw, architecture: declared }).architecture, declared)
  const { architecture: own, ...bare } = raw
  assert.equal(parseSite(bare).architecture, undefined)
  assert.deepEqual(parseSite(raw).architecture, own)
  for (const name of ['../src/money', '@site/shared/money/', 'node:fs', ''])
    assert.throws(
      () => parseSite({ ...raw, architecture: { domainPackages: [name] } }),
      /architecture/,
    )
})
