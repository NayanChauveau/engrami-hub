import assert from 'node:assert/strict'
import type { SanitizedConfig } from 'payload'
import { type AdminMenu, DEFAULT_ADMIN_MENU } from '../../src/core/payload/admin-groups'
import type { SiteModule } from '../../src/core/modules/types'

/** Runs `build` with the variables a config needs, without a database connection. */
async function withConfigEnvironment<T>(build: () => Promise<T>): Promise<T> {
  const keys = ['PAYLOAD_SECRET', 'DATABASE_URL', 'APP_URL'] as const
  const saved = keys.map((key) => process.env[key])
  Object.assign(process.env, {
    PAYLOAD_SECRET: 'x'.repeat(32),
    DATABASE_URL: 'postgres://user:pass@localhost:5432/none',
    APP_URL: 'http://localhost:3000',
  })
  try {
    return await build()
  } finally {
    keys.forEach((key, index) => {
      const value = saved[index]
      if (value === undefined) Reflect.deleteProperty(process.env, key)
      else process.env[key] = value
    })
  }
}

/** Builds the real core config around the given modules, without a database connection. */
export function builtConfig(
  modules: readonly SiteModule[],
  menu?: AdminMenu,
): Promise<SanitizedConfig> {
  return withConfigEnvironment(async () => {
    const { buildSiteConfig } = await import('../../src/core/payload/config')
    return buildSiteConfig({ modules, baseDir: process.cwd() + '/src', ...(menu ? { menu } : {}) })
  })
}

/** The site's own configuration (src/payload.config.ts: its modules, globals and menu). */
export function siteConfig(): Promise<SanitizedConfig> {
  return withConfigEnvironment(async () => (await import('../../src/payload.config')).default)
}

/** Menu groups in the order Payload's navigation shows them: first appearance, collections first. */
export function menuOrder(config: SanitizedConfig): string[] {
  const seen: string[] = []
  for (const entity of [...config.collections, ...config.globals]) {
    const group = entity.admin.group
    if (!entity.admin.hidden && typeof group === 'string' && !seen.includes(group)) seen.push(group)
  }
  return seen
}

/** The menu as Payload shows it: each group's entries (names), collections first, then globals. */
export function menuEntries(config: SanitizedConfig): Record<string, string[]> {
  const menu: Record<string, string[]> = {}
  const name = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value))
  for (const collection of config.collections)
    if (!collection.admin.hidden && typeof collection.admin.group === 'string')
      (menu[collection.admin.group] ??= []).push(name(collection.labels.plural))
  for (const global of config.globals)
    if (!global.admin.hidden && typeof global.admin.group === 'string')
      (menu[global.admin.group] ??= []).push(name(global.label))
  return menu
}

/**
 * Every visible entry sits in a group of the menu (none falls into Payload's « Collections » or
 * « Globals(es) »), API tab hidden, and the groups show in the menu's order.
 */
export function assertMenu(config: SanitizedConfig, menu: AdminMenu = DEFAULT_ADMIN_MENU): void {
  for (const entity of [...config.collections, ...config.globals]) {
    // Payload adds its own internal collections (payload-kv, preferences...) after the plugins.
    if (entity.slug.startsWith('payload-')) continue
    assert.equal(entity.admin.hideAPIURL, true, `${entity.slug} shows its API tab`)
    if (!entity.admin.hidden)
      assert.ok(
        (menu.groups as readonly unknown[]).includes(entity.admin.group),
        `${entity.slug} has no known group (${JSON.stringify(entity.admin.group)})`,
      )
  }
  // The menu order is the collections' order, and Payload tries the sign-in strategies of each
  // collection in that order (the administrators' TOTP one included): the administrators' must
  // come first, or a visitor's session would win in /admin. Payload leaves `auth` unset on the
  // other collections, whatever its types say.
  const auth = config.collections
    .filter((collection) => Boolean(collection.auth as unknown))
    .map((c) => c.slug)
  assert.equal(auth[0], config.admin.user, `${auth.join(', ')} : les administrateurs d’abord`)
  const names = menuOrder(config)
  assert.deepEqual(
    names,
    menu.groups.filter((group) => names.includes(group)),
  )
}
