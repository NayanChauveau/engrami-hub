import type { CollectionConfig, GlobalConfig, TaskConfig } from 'payload'
import type { ReadModels } from './read-models'

/**
 * Parts of the core that modules may extend without depending on a module of that name:
 * `site-settings` takes the checks that keep the site in maintenance (SiteSettings.ts);
 * `live-payments` takes whether a payment module takes real money (read by the accounts module,
 * which closes its review account then); `email-journal` keeps the site's journal of the emails
 * sent at once (src/core/email/send.ts, the notifications module's).
 */
export const CORE_EXTENSION_TARGETS: readonly string[] = [
  'site-settings',
  'live-payments',
  'email-journal',
]

/** An index a module adds to one of its tables (SchemaComplement.indexes). */
export interface SchemaIndex {
  name: string
  using: 'btree' | 'gin'
  /** A column of the table (with its operator class), or an SQL expression on its columns. */
  on: { column: string; opclass?: string } | { expression: string }
  /** Only the rows this SQL keeps. */
  where?: string
}

/** What one table needs beyond its collection, in the base's own names. */
export interface SchemaComplement {
  /** The table's name in the base (`follows`, `structure_circles`…). */
  table: string
  /** Unique indexes on the rows that `where` keeps (SQL on this table's columns). */
  uniqueIndexes?: readonly { name: string; columns: readonly string[]; where: string }[]
  /**
   * Indexes Payload cannot pose, for a search or a queue: a GIN on a column or an expression
   * (pg_trgm's `gin_trgm_ops`), a btree on the rows that `where` keeps. Created by a migration of
   * the module, under the same name; declared here, the schema checks know them.
   */
  indexes?: readonly SchemaIndex[]
  /** The `ON DELETE` of the foreign key that Payload poses on this column. */
  onDelete?: readonly {
    column: string
    action: 'cascade' | 'restrict' | 'no action' | 'set null' | 'set default'
  }[]
}

/**
 * An optional part of the site (orders, payment, uploads…). A site keeps or deletes a module by
 * its one line in src/modules/index.ts; the core never imports a module (tests/architecture.test.ts).
 */
export interface SiteModule {
  name: string
  dependsOn: readonly string[]
  collections?: readonly CollectionConfig[]
  globals?: readonly GlobalConfig[]
  /** Payload job tasks. */
  tasks?: readonly TaskConfig[]
  /** Job queues run every minute by the web container when JOBS_AUTORUN=true. */
  queues?: readonly string[]
  /** Files under src/app that only re-export this module's handlers or pages. */
  routes?: readonly string[]
  /**
   * The module's public pages, each with its address in every language, listed in the sitemap
   * (src/app/sitemap.ts): a site without the module never lists them.
   */
  publicPages?: readonly Readonly<Record<'fr' | 'en', string>>[]
  /**
   * The module's private pages, never crawled (robots.txt disallow): a site without the module
   * never names them.
   */
  privatePaths?: readonly string[]
  /**
   * The other files outside src/modules that exist only for this module (pages, scripts, tests),
   * deleted with it by scripts/remove-module.mjs (tests/architecture.test.ts checks the list).
   */
  files?: readonly string[]
  /**
   * Deploy secrets that only this module reads (`deploy.requiredSecrets` and `github.secrets` of
   * site.config.json). scripts/remove-module.mjs takes them out of the configuration and the deploy
   * files with the module; `pnpm starter:add` names them (starter.json lists them too).
   */
  secrets?: readonly string[]
  /**
   * This module's migrations (names in src/migrations). A deployed site keeps them and adds a
   * removal migration; a site that never deployed the module deletes them
   * (`pnpm module:remove --delete-migrations`, which init-site uses).
   */
  migrations?: readonly string[]
  /**
   * What this module's tables need beyond what Payload's collections can say: unique indexes on
   * part of the rows, and foreign keys whose `ON DELETE` differs from Payload's (`set null`). The
   * configuration then knows what the module's migrations pose by hand, so the base equals the
   * configuration (tests/migrations.integration.ts) and `pnpm db:migrate:create` keeps them.
   * Nothing declared, nothing changes (src/core/payload/schema-complements.ts).
   */
  schema?: readonly SchemaComplement[]
  /**
   * Tables this module keeps outside Payload, to read fast, created with their indexes by one of
   * its migrations and rebuilt from its collections (src/core/modules/read-models.ts). The schema
   * checks leave them out, with their indexes, row security and extensions; each one declared must
   * exist once migrated, and none takes the name of a Payload table.
   */
  readModels?: ReadModels
  /**
   * Payload component paths (`/modules/x/admin/Y#Y`) rendered above the admin dashboard, for the
   * panels this module wants the administrator to see first.
   */
  dashboard?: readonly string[]
  /** One sample of each email this module sends, for the email test workflow (`previews`). */
  emailPreviews?(site: string): readonly { subject: string; body: string; html?: string }[]
  /**
   * What this module contributes to another one, keyed by the target module's name, or to a part
   * of the core (CORE_EXTENSION_TARGETS).
   */
  extensions?: Readonly<Record<string, unknown>>
  /** Called once all modules are known; returns what depends on the extensions received. */
  setup?(context: {
    extensionsFor(target: string): readonly unknown[]
  }): Pick<SiteModule, 'collections' | 'globals' | 'tasks'>
}
