// The source maps of the site's build, sent to Sentry so that its stacks are readable
// (src/core/errors/tracking.ts). next.config.mjs loads it in Node, before any TypeScript: standard
// library only. Off unless site.config.json names the Sentry project (`errorTracking.sourceMaps`)
// and the build has the token (SENTRY_AUTH_TOKEN, a build secret of the CI, never in the image).

/**
 * The options of withSentryConfig (@sentry/nextjs) for this build, or null: nothing is sent.
 * @param {{ errorTracking?: { dsn?: string, sourceMaps?: { org: string, project: string, url?: string } } | null }} site
 * @param {{ SENTRY_AUTH_TOKEN?: string | undefined, SENTRY_RELEASE?: string | undefined }} env
 */
export function sourceMapUpload(site, env) {
  const target = site.errorTracking?.sourceMaps
  const authToken = env.SENTRY_AUTH_TOKEN?.trim()
  if (!target || !authToken) return null
  const release = env.SENTRY_RELEASE?.trim()
  return {
    org: target.org,
    project: target.project,
    ...(target.url ? { sentryUrl: target.url } : {}),
    authToken,
    // The image's release (its git commit), the one its server and its pages report
    // (activeErrorTracking): the events find their maps. Kept out of the client bundles, whose
    // names then do not change from one release to the next.
    ...(release ? { release: { name: release, inject: false } } : {}),
    // The client maps leave the build once sent: the public pages never serve the sources.
    sourcemaps: { deleteSourcemapsAfterUpload: true },
    telemetry: false,
    silent: true,
    /**
     * A failed upload never fails the build: the site still ships, with unreadable stacks.
     * @param {Error} error
     */
    errorHandler: (error) => {
      console.warn(`Source maps non envoyées à Sentry : ${error.message}`)
    },
  }
}
