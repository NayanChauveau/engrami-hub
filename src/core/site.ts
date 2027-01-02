import './zod'
import { z } from 'zod'
import raw from '../../site.config.json'
import { emailThemeSchema } from './email/theme'

/**
 * Every per-site value lives in site.config.json (repository root). The consistency rules below
 * are the copied-site guard: a configuration edited only in part (new slug, old directory, volumes
 * or routers of another site) is refused before anything reads it.
 */
const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
const secretName = z.string().regex(/^[A-Z][A-Z0-9_]*$/)
const seconds = z.number().int().min(1).max(900)
// A path of the repository, from its root: no absolute path, no way out of it.
const repositoryPath = z.string().regex(/^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[^\0]+$/)

const appScheme = z
  .string()
  .regex(/^[a-z][a-z0-9]{1,30}$/)
  .refine((scheme) => !['http', 'https', 'file', 'mailto', 'data', 'ftp'].includes(scheme))

const schema = z.object({
  slug,
  identity: z.object({
    displayName: z.string().min(1),
    domain: z.string().min(1),
    locales: z.array(z.string().min(2)).min(1),
    defaultLocale: z.string().min(2),
  }),
  app: z.object({
    port: z.number().int().min(1024).max(65535),
    logService: z.string().min(1),
    userAgent: z.string().min(1),
  }),
  // One section per module that reads settings; absent when the site does not have the module.
  modules: z.object({
    // A mobile app of the site signs visitors in through Better Auth (accounts): its URL scheme.
    accounts: z
      .object({
        mobileScheme: appScheme.optional(),
        // The app of a deploy stage (deploy.stages), its own scheme: two apps side by side on one
        // phone never take each other's links. Read through src/core/mobile-scheme.ts only.
        stageSchemes: z.record(z.string().regex(/^[a-z][a-z0-9]{1,15}$/), appScheme).optional(),
        // The review account of a store (App Review), drawn in the administration
        // (src/modules/accounts/review-account.ts). Absent: no such account, no admin entry.
        reviewAccount: z.boolean().optional(),
        // An administrator signed in on the site with a visitor account is offered, on the
        // administration's unauthorized page, to sign in as an administrator (its visitor session
        // is closed first). Absent: only « Retour au site », as before.
        adminSignIn: z.boolean().optional(),
        // The ways to sign in (CPT-097, the sign-in architecture, doc 71), in the order the sign-in
        // screen shows them: a way not listed is closed (no button, no route). The code by email
        // is always open. Absent: the code, the link, Google and Apple, as before.
        methods: z
          .array(z.enum(['email-code', 'email-link', 'google', 'apple', 'passkey']))
          .min(1)
          .optional(),
        // How long a session lasts, in days, by client (CPT-102, doc 71): the site's mobile app
        // and the browsers, each sliding by its own length when used. Absent: 7 days, as before.
        sessions: z
          .object({
            app: z.number().int().min(1).max(400).optional(),
            web: z.number().int().min(1).max(400).optional(),
          })
          .optional(),
      })
      .optional(),
    // The card payments (payments-stripe): `threeDSecure: 'always'` asks the bank to verify every
    // card paid online (3-D Secure), which shifts a fraud's dispute to the bank. Absent or
    // 'automatic': Stripe decides, as before.
    payments: z.object({ threeDSecure: z.enum(['automatic', 'always']).optional() }).optional(),
    // The notifications: how many days the journal of the email queue keeps an email that left or
    // was given up (absent: 365), and the mail provider's daily cap (absent: none, nothing counted):
    // warned at 80 %, the queue holding until the next day from 90 % (CPT-043). `emailFallback`:
    // the email of a kind that is not mandatory leaves only when no other channel (the phone)
    // reached the person (absent: always, as before).
    notifications: z
      .object({
        emailRetentionDays: z.number().int().min(1).max(3650).optional(),
        dailyLimit: z.number().int().min(10).optional(),
        emailFallback: z.boolean().optional(),
      })
      .optional(),
    orders: z
      .object({
        referencePrefix: z.string().regex(/^[A-Z]{2,6}$/),
        accessCookiePrefix: z.string().min(1),
        trackingPath: z.string().startsWith('/'),
        accessPath: z.string().startsWith('/'),
      })
      .optional(),
  }),
  deploy: z.object({
    directory: z.string(),
    composeProject: z.string(),
    imageRepository: z.string().regex(/^ghcr\.io\/[a-z0-9_.-]+\/[a-z0-9_.-]+$/),
    volumeOwnerLabel: z.string().regex(/^[a-z0-9-]+\.owner$/),
    volumes: z.object({
      database: z.string(),
      media: z.string().nullable(),
      legacyDatabase: z.string().nullable(),
    }),
    database: z.object({ name: z.string().min(1), user: z.string().min(1) }),
    traefikName: z.string(),
    defaultHost: z.string().min(1),
    protectedHosts: z.array(z.string().min(1)),
    protectedHealthUrl: z.url(),
    // Deploy kit options, read by deploy/site_config.py (which holds the full rules).
    opsJobs: z.array(slug),
    requiredSecrets: z.array(secretName).optional(),
    optionalSecrets: z.array(secretName).optional(),
    // Optional secrets a stage never receives, besides every *_LIVE_* one (deploy/site_config.py).
    productionOnlySecrets: z.array(secretName).optional(),
    payments: z.boolean().optional(),
    email: z.boolean().optional(),
    // The realtime server (src/modules/realtime, service `realtime` of docker-compose.prod.yml): off
    // when absent, as for every site that does not set it.
    realtime: z.boolean().optional(),
    quietWindow: z.boolean(),
    wwwRedirect: z.boolean(),
    timings: z
      .object({
        settleSeconds: seconds.optional(),
        drainSeconds: seconds.optional(),
        healthTimeoutSeconds: seconds.optional(),
      })
      .strict()
      .optional(),
    // Production's own compose files (deploy/*.yml), added after docker-compose.prod.yml, as a
    // stage's composeFiles (deploy/site_config.py holds the full rules). None by default.
    composeFiles: z.array(z.string()).optional(),
    // Deploy stages next to production (deploy/site_config.py holds the full rules).
    stages: z.record(z.string(), z.unknown()).optional(),
  }),
  // Read by deploy/smoke.py, and its routes by deploy/release.py after each deploy
  // (deploy/site_config.py holds the full rules).
  smoke: z
    .object({
      pages: z
        .array(z.object({ path: z.string().startsWith('/'), contains: z.string().min(1) }).strict())
        .min(1),
      extension: z.string().optional(),
      routes: z.array(z.string().startsWith('/')).optional(),
    })
    .strict(),
  github: z.object({ secrets: z.array(z.string()), variables: z.array(z.string()) }),
  maintenance: z
    .object({
      // What stays open while « Site en maintenance » is ticked (src/core/http/maintenance-paths.ts):
      // paths without the locale, each with everything under it, `*` for one segment. Absent or
      // empty: every page is closed to visitors, sign-in and legal pages included (a site kept
      // closed; accountPaths may still open sign-out to a signed-in account).
      openPaths: z.array(z.string().regex(/^(?:\/(?:[a-z0-9-]+|\*))+$/)).optional(),
      // Open to any signed-in account, not to a visitor without one (an app's API: its accounts
      // reach it signed in), matched like openPaths. Absent: only openPaths, administrators and
      // the « Comptes de test » get through, as before.
      accountPaths: z.array(z.string().regex(/^(?:\/(?:[a-z0-9-]+|\*))+$/)).optional(),
      // Unticking maintenance is refused while a module says the site is not ready (Stripe still
      // in test mode: SiteSettings.ts, extension `site-settings`). Absent: the site opens freely.
      openingChecks: z.boolean().optional(),
    })
    .strict()
    .optional(),
  // The look of every email (src/core/email/theme.ts); absent: the starter's.
  email: emailThemeSchema.optional(),
  // The build caches `pnpm menage` clears in a quiet worktree besides `.next` (an app's native build
  // folders, paths in the worktree), scripts/disk-caches.mjs; absent: `.next` only.
  menage: z
    .object({ caches: z.array(repositoryPath) })
    .strict()
    .optional(),
  // Audience measurement (self-hosted Umami, src/core/http/analytics.ts); null or absent: off.
  analytics: z
    .object({
      host: z
        .url({ protocol: /^https$/ })
        .refine((value) => URL.canParse(value) && new URL(value).origin === value, 'origin'),
      websiteId: z.uuid(),
      // Other private pages, never sent (src/core/http/analytics.ts, privatePaths): address
      // templates such as "/{locale}/p" or "/{locale}/compte/*"; each covers its sub-pages.
      privatePaths: z
        .array(z.string().regex(/^(?:\/(?:\{locale\}|\*|[A-Za-z0-9._~-]+))+$/))
        .max(50)
        .optional(),
    })
    .strict()
    .nullable()
    .optional(),
  // Trivy (scripts/security-scan.mjs, which holds the rule): the severities that fail the check.
  // Absent: HIGH and CRITICAL, as for every site; a site may add MEDIUM or LOW, never drop those.
  security: z
    .object({
      severity: z
        .array(z.enum(['UNKNOWN', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL']))
        .refine((levels) => levels.includes('HIGH') && levels.includes('CRITICAL'), 'floor'),
    })
    .strict()
    .optional(),
  // The architecture test (tests/architecture.test.ts): pure packages of the site (no I/O, no
  // clock) that its modules' domain and application layers may import, such as the money rules
  // shared with an app (`@site/shared/money`). Absent: none, as for every site.
  architecture: z
    .object({
      domainPackages: z.array(z.string().regex(/^(?:@[a-z0-9-]+\/)?[a-z0-9-]+(?:\/[a-z0-9-]+)*$/)),
    })
    .strict()
    .optional(),
  // How an amount is written (src/core/domain/money.ts): `intl` (absent, as for every site so far)
  // « 1 250,00 € », or `plain` « 1 250 € », with a plain no-break space and cents only when there
  // are some, the format of a site whose app writes its prices by hand.
  prices: z
    .object({ style: z.enum(['intl', 'plain']) })
    .strict()
    .optional(),
  // Public path prefixes a preproduction stage opens without its access code (stage-access.ts):
  // a file a third party loads without the code (« /api/polices/ », a font Stripe's frame reads).
  // Under /api/ only, ending with « / ». Absent: only the access page, assets and health.
  stageAccess: z
    .object({ openPaths: z.array(z.string().regex(/^\/api\/[a-z0-9-]+\/$/)).max(10) })
    .strict()
    .optional(),
  // Request bodies over 1 MB, on the paths a site names (an upload of a large JSON, say): each its
  // own limit, 50 MB at most (src/core/http/body-limits.mjs, read by the proxy and next.config.mjs).
  requests: z
    .object({
      bodyLimits: z
        .array(
          z
            .object({
              path: z.string().regex(/^\/[^\s?#]*$/),
              maxBytes: z
                .number()
                .int()
                .min(1)
                .max(50 * 1024 * 1024),
            })
            .strict(),
        )
        .max(20)
        .optional(),
      // The routes that read their own body, under /api/envois/ (src/core/http/upload-route.ts):
      // each its limit in bytes, counted as the body arrives, with no cap above; `public`, an
      // address under /api/ that Traefik rewrites to the route (/api/publish → /api/envois/publish).
      streamRoutes: z
        .array(
          z
            .object({
              path: z.string().regex(/^\/api\/envois\/[A-Za-z0-9/._~-]+$/),
              maxBytes: z.number().int().min(1),
              public: z
                .string()
                .regex(/^\/api\/(?!envois\/)[A-Za-z0-9/._~-]+$/)
                .optional(),
            })
            .strict()
            .refine(
              (route) => !route.public || route.path === `/api/envois/${route.public.slice(5)}`,
              {
                message: 'public: /api/<x> se réécrit en /api/envois/<x>, le path de la route',
              },
            ),
        )
        .max(50)
        .optional(),
      // The site's own Traefik middlewares on its routes read as a stream (a rate bucket), by name
      // after `<site>-`, defined in its compose file: both addresses of each route take them (router
      // <site>-stream, deploy/site_config.py).
      streamMiddlewares: z
        .array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/))
        .max(5)
        .optional(),
    })
    .strict()
    .optional(),
  // The site's own permanent redirects (308), each an old path of the site to its new one: never
  // another domain (src/core/http/site-redirects.mjs, read by next.config.mjs).
  redirects: z
    .array(
      z
        .object({
          from: z.string().regex(/^\/(?!\/)[^\s\\:?#]*$/),
          to: z.string().regex(/^\/(?!\/)[^\s\\:?#]*$/),
        })
        .strict(),
    )
    .max(50)
    .optional(),
  // The site's terms: of sale (by default), or of use for a site that sells nothing (point 6 of
  // the sites going up to prochaine): the page, its address and its name follow; the other
  // address redirects to it.
  legal: z
    .object({ terms: z.enum(['sale', 'use']) })
    .strict()
    .optional(),
  // Words a site's values share with generic code (its slug's first part is an ordinary word):
  // left out of the site-values check (scripts/site-values.mjs).
  siteValues: z
    .object({ shared: z.array(z.string().min(2)).max(10) })
    .strict()
    .optional(),
  // robots.txt. disallow: paths search engines are asked not to crawl, besides the kit's and the
  // modules', each with or without its locale (« /d/ », « /preview/ »). sitemaps: the site's own
  // sitemaps, listed after the kit's /sitemap.xml, each a path on the site (« /decks-sitemap.xml »).
  robots: z
    .object({
      disallow: z
        .array(z.string().regex(/^\/[a-z0-9/_-]*$/))
        .max(20)
        .optional(),
      sitemaps: z
        .array(
          z
            .string()
            .regex(/^\/[a-z0-9/_.-]*[a-z0-9_-]$/)
            .refine((path) => !path.includes('..') && !path.includes('//'), 'A plain path')
            .refine((path) => path !== '/sitemap.xml', 'The kit lists its own sitemap'),
        )
        .max(10)
        .refine((paths) => new Set(paths).size === paths.length, 'Each sitemap once')
        .optional(),
    })
    .strict()
    .optional(),
  // The pages that open Stripe's embedded components (src/core/http/csp.ts): each path with its
  // locale (« /fr/compte/paiements »), its subpaths too. Absent: no page opens them, frames closed.
  // framePages: the pages that frame something of their own (a preview of a map, say), each with
  // the origins its frames may load: 'self' or an https origin, never a wildcard nor a keyword.
  // A page reached by a client-side navigation keeps the policy of the page it started from: list
  // every public page from which a visitor goes to a page that frames, not only that page.
  csp: z
    .object({
      stripeConnectPages: z.array(z.string().regex(/^\/[a-z0-9/-]+$/)).max(20),
      framePages: z
        .array(
          z
            .object({
              path: z.string().regex(/^\/[a-z0-9/-]+$/),
              origins: z
                .array(
                  z.union([
                    z.literal("'self'"),
                    z.string().regex(/^https:\/\/[a-z0-9.-]+(:\d+)?$/),
                  ]),
                )
                .min(1)
                .max(5),
            })
            .strict(),
        )
        .max(20)
        .optional(),
    })
    .strict()
    .optional(),
  // The design system's tools (scripts/design-system/, DESIGN_SYSTEM.md « Les outils du design
  // system »): the guard of its components, the ratchet of the values written by hand, the
  // comparison of its stories with the boards of the canvas. Absent: none runs, as for every site
  // so far. scripts/design-system/reglages.mjs fills the defaults.
  designSystem: z
    .object({
      // The site's module (perSite): canvas(root), design(root), planches().
      module: repositoryPath.optional(),
      components: z
        .object({
          site: repositoryPath,
          app: repositoryPath.optional(),
          contract: repositoryPath.optional(),
        })
        .strict(),
      classes: z
        .object({ prefix: z.string().regex(/^[a-z]+-$/), stylesheet: repositoryPath })
        .strict(),
      boards: z
        .object({
          prefix: z
            .string()
            .regex(/^[A-Za-z]+-$/)
            .optional(),
          extension: z
            .string()
            .regex(/^(\.[a-z]+)+$/)
            .optional(),
          foundations: z.array(z.string().min(1)).optional(),
          aliases: z.record(z.string(), z.string().min(1)).optional(),
        })
        .strict()
        .optional(),
      guard: z
        .object({
          ratchet: repositoryPath.optional(),
          inProgress: repositoryPath.optional(),
          alsoWrite: z
            .object({ cwd: repositoryPath, command: z.array(z.string().min(1)).min(1) })
            .strict()
            .optional(),
        })
        .strict()
        .optional(),
      handValues: z
        .object({
          baseline: repositoryPath.optional(),
          styles: z.array(repositoryPath).optional(),
          skippedStyles: z.array(repositoryPath).optional(),
          screens: z.array(repositoryPath).optional(),
        })
        .strict()
        .optional(),
      compare: z
        .object({
          storybook: repositoryPath,
          faces: z.array(z.string().regex(/^(italic )?\d+ \S+ ".+"$/)),
          stylesheet: z.string().min(1).optional(),
          captures: repositoryPath.optional(),
          tolerance: z.number().gt(0).lt(1).optional(),
          rowLabel: z.string().min(1).optional(),
          rootClass: z.string().min(1).optional(),
        })
        .strict()
        .optional(),
    })
    .strict()
    .optional(),
  // Error tracking (Sentry, src/core/errors/tracking.ts); null or absent: off. The DSN is public.
  errorTracking: z
    .object({
      dsn: z
        .url({ protocol: /^https$/ })
        .refine((value) => URL.canParse(value) && new URL(value).username !== '', 'dsn'),
      // The Sentry project the build sends its source maps to (src/core/errors/source-maps.mjs),
      // with SENTRY_AUTH_TOKEN, a build secret. Never the token itself. Absent: nothing is sent.
      sourceMaps: z
        .object({
          org: z.string().min(1),
          project: z.string().min(1),
          url: z.url({ protocol: /^https$/ }).optional(),
        })
        .strict()
        .optional(),
    })
    .strict()
    .nullable()
    .optional(),
})

export type SiteConfig = z.infer<typeof schema>

/** Validates a raw configuration; throws an Error naming the faulty key. */
export function parseSite(input: unknown): SiteConfig {
  const result = schema.safeParse(input)
  if (!result.success) {
    const issue = result.error.issues[0]
    throw new Error(`site.config.json: ${issue ? issue.path.join('.') : '?'} invalide`)
  }
  const config = result.data
  const { deploy } = config
  const rules: [string, boolean][] = [
    ['deploy.directory', deploy.directory === `/srv/${config.slug}`],
    ['deploy.composeProject', deploy.composeProject === `${config.slug}-prod`],
    ['deploy.traefikName', deploy.traefikName === config.slug],
    [
      'deploy.volumes',
      Object.values(deploy.volumes).every(
        (volume) => volume === null || volume.startsWith(`${deploy.composeProject}-`),
      ),
    ],
    ['deploy.defaultHost', !deploy.protectedHosts.includes(deploy.defaultHost)],
    ['identity.defaultLocale', config.identity.locales.includes(config.identity.defaultLocale)],
  ]
  for (const [key, ok] of rules)
    if (!ok) throw new Error(`site.config.json: ${key} ne correspond pas au slug ${config.slug}`)
  return config
}

export const site: SiteConfig = parseSite(raw)

/** Local development origin (next dev, tests). */
export const devOrigin = `http://localhost:${site.app.port}`
