import { existsSync } from 'node:fs'

// Created in the old container by deploy/release.py just before it stops: Traefik's health check
// on /api/ready then takes it out of rotation, so no request reaches it as it closes.
export const DRAIN_FLAG = '/tmp/draining'

const COMMIT = /^[0-9a-f]{40}$/

/**
 * The commit this container's deploy ran (deploy/release.py sets RELEASE_COMMIT), or null outside a
 * deploy. What is delivered after the site waits for it: a site's app reaches phones only once the
 * site it calls serves its code (a site's app workflow, job `site`, tests/test_workflows.py).
 */
export function releaseCommit(value: string | undefined = process.env['RELEASE_COMMIT']) {
  return value && COMMIT.test(value) ? value : null
}

// No database call: a slow Postgres must not make Traefik drop the whole site.
export function readiness(flag: string = DRAIN_FLAG, commit = releaseCommit()): Response {
  if (existsSync(flag)) return Response.json({ status: 'draining' }, { status: 503 })
  return Response.json(commit ? { status: 'ready', commit } : { status: 'ready' })
}
