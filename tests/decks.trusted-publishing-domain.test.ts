import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { test } from 'node:test'
import {
  checkPolicy,
  isWorkflowFileName,
  parseClaims,
  provenanceOf,
  type GithubClaims,
  type PublishPolicy,
} from '../src/modules/decks/domain/trusted-publishing'
import {
  isPublishTokenFormat,
  isSessionTokenFormat,
  newPublishToken,
  SESSION_TOKEN_PREFIX,
} from '../src/modules/decks/domain/token'

const random = (n: number) => new Uint8Array(randomBytes(n))
const hash = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')

const claims = (over: Partial<GithubClaims> = {}): GithubClaims => ({
  repository: 'octo-author/verbs-deck',
  repositoryId: 123,
  repositoryOwnerId: 7,
  eventName: 'push',
  ref: 'refs/heads/main',
  workflowRef: 'octo-author/verbs-deck/.github/workflows/deck.yml@refs/heads/main',
  sha: 'a'.repeat(40),
  runId: '42',
  runAttempt: '1',
  jti: 'jti-1',
  visibility: 'public',
  ...over,
})
const policy = (over: Partial<PublishPolicy> = {}): PublishPolicy => ({
  repositoryId: 123,
  ownerId: 7,
  publishBranch: 'main',
  publishWorkflow: 'deck.yml',
  ...over,
})
const rawClaims = (): Record<string, unknown> => ({
  repository: 'octo-author/verbs-deck',
  repository_id: '123',
  repository_owner_id: '7',
  event_name: 'push',
  ref: 'refs/heads/main',
  workflow_ref: 'octo-author/verbs-deck/.github/workflows/deck.yml@refs/heads/main',
  sha: 'a'.repeat(40),
  run_id: '42',
  run_attempt: '1',
  jti: 'jti-1',
  repository_visibility: 'public',
})

void test('checkPolicy accepts a push on the branch through the workflow', () => {
  assert.equal(checkPolicy(claims(), policy()), null)
})
void test('checkPolicy refuses another owner id', () => {
  assert.equal(checkPolicy(claims({ repositoryOwnerId: 99 }), policy()), 'owner')
})
void test('checkPolicy refuses another repository id as owner', () => {
  assert.equal(checkPolicy(claims({ repositoryId: 124 }), policy()), 'owner')
})
for (const eventName of ['pull_request', 'pull_request_target', 'schedule', 'release'])
  void test(`checkPolicy refuses ${eventName}`, () => {
    assert.equal(checkPolicy(claims({ eventName }), policy()), 'event')
  })
void test('checkPolicy accepts workflow_dispatch', () => {
  assert.equal(checkPolicy(claims({ eventName: 'workflow_dispatch' }), policy()), null)
})
void test('checkPolicy refuses a tag and another branch', () => {
  assert.equal(checkPolicy(claims({ ref: 'refs/tags/v1' }), policy()), 'branch')
  assert.equal(checkPolicy(claims({ ref: 'refs/heads/dev' }), policy()), 'branch')
})
void test('checkPolicy refuses another workflow file or a workflow at another ref', () => {
  assert.equal(
    checkPolicy(
      claims({ workflowRef: 'octo-author/verbs-deck/.github/workflows/other.yml@refs/heads/main' }),
      policy(),
    ),
    'workflow',
  )
  assert.equal(
    checkPolicy(
      claims({ workflowRef: 'octo-author/verbs-deck/.github/workflows/deck.yml@refs/heads/dev' }),
      policy(),
    ),
    'workflow',
  )
})
void test('checkPolicy compares the workflow path after a renamed repository', () => {
  assert.equal(
    checkPolicy(
      claims({
        repository: 'octo-author/renamed',
        workflowRef: 'octo-author/renamed/.github/workflows/deck.yml@refs/heads/main',
      }),
      policy(),
    ),
    null,
  )
})
void test('parseClaims reads numeric strings and refuses a missing claim', () => {
  assert.equal(parseClaims(rawClaims())?.repositoryId, 123)
  assert.equal(parseClaims(rawClaims())?.repositoryOwnerId, 7)
  assert.equal(parseClaims({ ...rawClaims(), repository_owner_id: undefined }), null)
  assert.equal(parseClaims({ ...rawClaims(), repository_id: 'abc' }), null)
  assert.equal(parseClaims({ ...rawClaims(), repository_visibility: 'weird' }), null)
  assert.equal(parseClaims(null), null)
  assert.equal(parseClaims('x'), null)
})
void test('isWorkflowFileName', () => {
  for (const ok of ['deck.yml', 'publish-deck.yaml']) assert.ok(isWorkflowFileName(ok))
  for (const bad of ['deck', '../deck.yml', 'a/deck.yml', 'deck.yml ', ''])
    assert.ok(!isWorkflowFileName(bad))
})
void test('provenanceOf builds the run URL and the privacy', () => {
  assert.equal(
    provenanceOf(claims()).runUrl,
    'https://github.com/octo-author/verbs-deck/actions/runs/42/attempts/1',
  )
  assert.equal(provenanceOf(claims({ visibility: 'internal' })).private, true)
  assert.equal(provenanceOf(claims()).private, false)
})
void test('session tokens have their own prefix', () => {
  const { token } = newPublishToken(random, hash, SESSION_TOKEN_PREFIX)
  assert.ok(isSessionTokenFormat(token) && !isPublishTokenFormat(token))
  assert.ok(!isSessionTokenFormat(newPublishToken(random, hash).token))
})
