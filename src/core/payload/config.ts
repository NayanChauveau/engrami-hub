import path from 'node:path'
import sharp from 'sharp'
import { config as loadEnv } from 'dotenv'
import { postgresAdapter } from '@payloadcms/db-postgres'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import { buildConfig, type GlobalConfig, type SanitizedConfig } from 'payload'
import { fr } from '@payloadcms/translations/languages/fr'
import {
  type AdminMenu,
  DEFAULT_ADMIN_MENU,
  descriptionInListOnly,
  placeInMenu,
  sortByAdminGroup,
  withFrenchDates,
  withoutApiTab,
  withoutLoneEditTab,
} from '@/core/payload/admin-groups'
import { isVerifiedAdmin } from '@/core/payload/access'
import { restrictPayloadInternals } from '@/core/payload/internal-access'
import { Media } from '@/core/payload/collections/Media'
import { Users } from '@/core/payload/collections/Users'
import { LegalPages } from '@/core/payload/globals/LegalPages'
import { SiteSettings } from '@/core/payload/globals/SiteSettings'
import { authEmailAdapter } from '@/core/email/auth-email'
import { logger } from '@/core/logger'
import { totpPlugins } from '@/core/admin/totp'
import {
  ADMIN_GUARD_PROVIDER,
  FRENCH_DATES_PROVIDER,
  UNAUTHORIZED_VIEW,
} from '@/core/admin/admin-guard'
import { adminTranslations } from '@/core/admin/translations'
import { ADMIN_GRAPHICS, ADMIN_ICON } from '@/core/admin/graphics'
import { assertAdminLinks } from '@/core/admin/links'
import { readModelOwners, resolveModules } from '../modules/resolve'
import { assertReadModelNames, readModelTablesFilter } from '../modules/read-models'
import { schemaComplements } from './schema-complements'
import type { SiteModule } from '../modules/types'
import { devOrigin, site } from '../site'
import { instrumentTask } from './job-logs'
import { leaveUnknownJobs, reviveUnregisteredJobs } from './known-jobs'
import { withoutNeedlessLock } from './locks'

/** « Anglais » for `en`: the name of a content language in the French administration. */
export function languageName(code: string): string {
  const name = new Intl.DisplayNames(['fr'], { type: 'language' }).of(code) ?? code
  return name.charAt(0).toUpperCase() + name.slice(1)
}

/**
 * How long a new database connection may take: 5 s, or DATABASE_CONNECT_TIMEOUT_MS (whole
 * milliseconds). `pnpm test` gives more (tests/run.mjs): its stages share one PostgreSQL side by
 * side, and a connection took over 5 s there while two seeds ran beside the concurrent payments of
 * the commerce test (9 December 2026).
 */
export function connectTimeout(env: Record<string, string | undefined>): number {
  const value = Number(env['DATABASE_CONNECT_TIMEOUT_MS'])
  return Number.isInteger(value) && value > 0 ? value : 5000
}

/**
 * The Payload configuration of a site: the core (users with two-factor login, media, settings,
 * legal pages, jobs, email, database, languages) plus what each module brings.
 */
export function buildSiteConfig(options: {
  modules: readonly SiteModule[]
  globals?: readonly GlobalConfig[]
  /** The site's menu (`@slot/admin-menu`); the starter's groups otherwise. */
  menu?: AdminMenu
  baseDir: string
}): Promise<SanitizedConfig> {
  const menu = options.menu ?? DEFAULT_ADMIN_MENU
  assertAdminLinks(menu.links ?? [])
  if (process.env.NODE_ENV !== 'production') loadEnv({ path: '.env.local', quiet: true })
  const secret = process.env['PAYLOAD_SECRET']
  const connectionString = process.env['DATABASE_URL']
  if (!secret || secret.length < 32)
    throw new Error('PAYLOAD_SECRET doit contenir au moins 32 caractères.')
  if (!connectionString) throw new Error('DATABASE_URL est requis.')
  const appURL = process.env['APP_URL'] || (process.env.NODE_ENV !== 'production' ? devOrigin : '')
  if (!appURL) throw new Error('APP_URL est requis en production.')
  const origin = new URL(appURL)
  if (origin.origin !== appURL || origin.username || origin.password)
    throw new Error('APP_URL doit être une origine sans chemin.')
  if (
    process.env.NODE_ENV === 'production' &&
    origin.protocol !== 'https:' &&
    !['localhost', '127.0.0.1'].includes(origin.hostname)
  )
    throw new Error('HTTPS est requis en production.')

  const resolved = resolveModules(options.modules)
  // The core's collections and globals too: a read model never takes a Payload table's name.
  assertReadModelNames(readModelOwners(options.modules), [
    Users,
    Media,
    SiteSettings,
    LegalPages,
    ...(options.globals ?? []),
  ])
  const tablesFilter = readModelTablesFilter(resolved.readModels.tables)
  const autoRun = process.env['JOBS_AUTORUN'] === 'true'
  const config = buildConfig({
    secret,
    sharp,
    // JSON logs (one line per event, errors with their stack) for Grafana: see src/core/logger.ts.
    logger,
    serverURL: appURL,
    csrf: [appURL],
    admin: {
      user: Users.slug,
      importMap: { baseDir: options.baseDir },
      // First provider, so before payload-totp's: a visitor never reaches its enrolment redirect.
      components: {
        providers: [ADMIN_GUARD_PROVIDER, FRENCH_DATES_PROVIDER],
        // Its button suits the session: Payload's logout cannot end a visitor's (admin-guard.ts).
        views: { unauthorized: { Component: UNAUTHORIZED_VIEW } },
        beforeDashboard: [...resolved.dashboard],
        // Says when the content language is not the main one (Payload keeps the last chosen).
        header: ['/core/admin/components/ContentLocaleNotice#ContentLocaleNotice'],
        // The site's name and icon instead of Payload's (login page, navigation).
        graphics: ADMIN_GRAPHICS,
        // The site's own pages (`links` of its menu, @slot/admin-menu), after the groups.
        afterNavLinks: [
          {
            path: '/core/admin/components/AdminLinks#AdminLinks',
            serverProps: { links: menu.links ?? [] },
          },
        ],
      },
      // Browser tabs read « Commandes - <site> », not « Commandes - Payload ».
      meta: {
        titleSuffix: ` - ${site.identity.displayName}`,
        icons: [{ rel: 'icon', type: 'image/svg+xml', url: ADMIN_ICON }],
        // No Open Graph image: the administration is private, and Payload's /api/og could not draw
        // the site's icon (a relative URL, no import map in an API route): it answered 502.
        defaultOGImageType: 'off',
      },
      // Payload's built-in avatar instead of Gravatar: no hash of the admin's email sent to a third
      // party, and nothing loaded from outside under the CSP (src/core/http/csp.ts).
      avatar: 'default',
      // French dates in fields and list cells, e.g. « 25 nov. 2026, 10:42 » (month names come from
      // the fr date-fns locale of the French admin language).
      dateFormat: 'd MMM yyyy, HH:mm',
    },
    // Before payload-totp wraps the access rules: they still say who may write (locks.ts).
    collections: [Users, Media, ...resolved.collections].map((collection) =>
      withoutNeedlessLock(collection),
    ),
    globals: [...(options.globals ?? []), ...resolved.globals, SiteSettings, LegalPages],
    upload: { limits: { fileSize: 10 * 1024 * 1024 } },
    // No route mounts it and the administration does not use it: off, so that adding the route by
    // mistake does not open resolvers that bypass the REST guards (restrictPayloadInternals).
    graphQL: { disable: true },
    jobs: {
      // Not wrapped by payload-totp: a password-only session must not run or queue jobs either.
      access: {
        run: ({ req }) => isVerifiedAdmin(req),
        queue: ({ req }) => isVerifiedAdmin(req),
        cancel: ({ req }) => isVerifiedAdmin(req),
      },
      deleteJobOnComplete: true,
      // One job per minute and per queue, run by the web container only (JOBS_AUTORUN=true).
      autoRun: autoRun
        ? resolved.queues.map((queue) => ({ cron: '* * * * *', queue, limit: 1 }))
        : [],
      // Each run logs its queue, duration, wait and outcome for Grafana (job-logs.ts).
      tasks: resolved.tasks.map((task) => instrumentTask(task)),
    },
    // A job of a task this server does not know (a deploy's next version queued it) stays in the
    // queue for the version that knows it; the web container takes back, at its start, those an
    // earlier version failed for that reason (known-jobs.ts).
    onInit: async (payload) => {
      leaveUnknownJobs(payload)
      if (!autoRun) return
      try {
        const revived = await reviveUnregisteredJobs(payload)
        if (revived.length)
          logger.info(
            { event: 'jobs-revived', ids: revived },
            'Tâches remises en file au démarrage',
          )
      } catch (err) {
        logger.error({ event: 'jobs-revived', err }, 'Tâches échouées non remises en file')
      }
    },
    email: authEmailAdapter(),
    editor: lexicalEditor(),
    db: postgresAdapter({
      pool: { connectionString, connectionTimeoutMillis: connectTimeout(process.env) },
      migrationDir: path.resolve(options.baseDir, 'migrations'),
      push: false,
      // The modules' read models are not Payload's: its schema checks leave them out.
      ...(tablesFilter ? { tablesFilter } : {}),
      // What the modules' tables need beyond their collections (SiteModule.schema); none, no hook.
      ...(resolved.schema.length ? { afterSchemaInit: [schemaComplements(resolved.schema)] } : {}),
    }),
    i18n: { supportedLanguages: { fr }, fallbackLanguage: 'fr', translations: adminTranslations },
    localization: {
      // Named in French in the content language picker (« Anglais », not « en »).
      locales: site.identity.locales.map((code) => ({ code, label: languageName(code) })),
      defaultLocale: site.identity.defaultLocale,
      fallback: true,
    },
    typescript: { outputFile: path.resolve(options.baseDir, 'payload-types.ts') },
    // Server-only wiring between modules (extensionsOf in src/core/modules/resolve.ts).
    // The menu's closed groups are read at each administrator's sign-in (core/admin/nav-groups.ts).
    custom: { site: { extensions: resolved.extensions, closedGroups: menu.closed ?? [] } },
    // Second factor for every administrator (TOTP), last so that it wraps every collection.
    plugins: [
      ...totpPlugins(),
      // Last, so that it also covers what plugins add: no API tab, and the menu follows the site's
      // (Payload lists groups in order of first appearance; the sort is stable).
      (config) => ({
        ...config,
        collections: sortByAdminGroup(
          (config.collections ?? []).map((collection) =>
            // Again for what plugins add: one they hide takes no lock either (access rules wrapped).
            withFrenchDates(
              withoutLoneEditTab(
                descriptionInListOnly(
                  withoutApiTab(
                    placeInMenu(
                      withoutNeedlessLock(collection, { hiddenOnly: true }),
                      'collection',
                      menu,
                    ),
                  ),
                ),
              ),
            ),
          ),
          menu,
        ),
        globals: sortByAdminGroup(
          (config.globals ?? []).map((global) =>
            withFrenchDates(withoutLoneEditTab(withoutApiTab(placeInMenu(global, 'global', menu)))),
          ),
          menu,
        ),
      }),
    ],
  })
  // Payload's own collections, added during sanitization, stay closed to visitor sessions.
  return config.then(restrictPayloadInternals)
}
