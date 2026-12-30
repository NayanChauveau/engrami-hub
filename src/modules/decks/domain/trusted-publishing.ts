/** Claims of a GitHub Actions OIDC token, as this module reads them (camelCase). */
export interface GithubClaims {
  repository: string
  repositoryId: number
  repositoryOwnerId: number
  eventName: string
  ref: string
  workflowRef: string
  sha: string
  runId: string
  runAttempt: string
  jti: string
  visibility: 'public' | 'private' | 'internal'
}

/** What a deck's owner configured: who may publish, from which branch and workflow file. */
export interface PublishPolicy {
  repositoryId: number
  ownerId: number
  publishBranch: string
  publishWorkflow: string
}

export type PolicyRefusal = 'owner' | 'event' | 'branch' | 'workflow'

export interface Provenance {
  repositoryId: number
  repository: string
  private: boolean
  sha: string
  ref: string
  workflowRef: string
  runUrl: string
}

const VISIBILITIES = ['public', 'private', 'internal'] as const
const ALLOWED_EVENTS = ['push', 'workflow_dispatch']
const WORKFLOW_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.ya?ml$/

const str = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' ? value : null

/** GitHub sends ids as numeric strings. */
function id(value: unknown): number | null {
  if (typeof value !== 'string' || !/^[0-9]{1,15}$/.test(value)) return null
  return Number(value)
}

/** `null` on any missing or ill-typed claim. */
export function parseClaims(payload: unknown): GithubClaims | null {
  if (typeof payload !== 'object' || payload === null) return null
  const p = payload as Record<string, unknown>
  const repository = str(p['repository'])
  const repositoryId = id(p['repository_id'])
  const repositoryOwnerId = id(p['repository_owner_id'])
  const eventName = str(p['event_name'])
  const ref = str(p['ref'])
  const workflowRef = str(p['workflow_ref'])
  const sha = str(p['sha'])
  const runId = str(p['run_id'])
  const runAttempt = str(p['run_attempt'])
  const jti = str(p['jti'])
  const visibility = VISIBILITIES.find((v) => v === p['repository_visibility'])
  if (
    repository === null ||
    repositoryId === null ||
    repositoryOwnerId === null ||
    eventName === null ||
    ref === null ||
    workflowRef === null ||
    sha === null ||
    runId === null ||
    runAttempt === null ||
    jti === null ||
    visibility === undefined
  )
    return null
  return {
    repository,
    repositoryId,
    repositoryOwnerId,
    eventName,
    ref,
    workflowRef,
    sha,
    runId,
    runAttempt,
    jti,
    visibility,
  }
}

/**
 * Whether the claims satisfy the owner's policy. The repository is matched by id (the lookup
 * does it); a mismatch here is reported as `owner`.
 */
export function checkPolicy(claims: GithubClaims, policy: PublishPolicy): PolicyRefusal | null {
  if (claims.repositoryOwnerId !== policy.ownerId || claims.repositoryId !== policy.repositoryId)
    return 'owner'
  if (!ALLOWED_EVENTS.includes(claims.eventName)) return 'event'
  if (claims.ref !== `refs/heads/${policy.publishBranch}`) return 'branch'
  const expected = `${claims.repository}/.github/workflows/${policy.publishWorkflow}@${claims.ref}`
  if (claims.workflowRef !== expected) return 'workflow'
  return null
}

/** A bare workflow file name under `.github/workflows`: no path, no spaces. */
export const isWorkflowFileName = (name: string): boolean => WORKFLOW_FILE.test(name)

export function provenanceOf(claims: GithubClaims): Provenance {
  return {
    repositoryId: claims.repositoryId,
    repository: claims.repository,
    private: claims.visibility !== 'public',
    sha: claims.sha,
    ref: claims.ref,
    workflowRef: claims.workflowRef,
    runUrl: `https://github.com/${claims.repository}/actions/runs/${claims.runId}/attempts/${claims.runAttempt}`,
  }
}

/** A commit's short form, as GitHub shows it: its first 7 characters. */
export const shortCommit = (sha: string): string => sha.slice(0, 7)

/** The repository on GitHub, by the `owner/name` recorded with the version. */
export const repositoryURL = (source: Provenance): string =>
  `https://github.com/${source.repository}`

/** The commit the version was built from, on GitHub. */
export const commitURL = (source: Provenance): string =>
  `${repositoryURL(source)}/commit/${encodeURIComponent(source.sha)}`
