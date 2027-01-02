/**
 * Trusted publishing: a deck's GitHub Actions workflow trades its OIDC token for a short-lived
 * `ens_` publish token valid for one deck, without any stored secret. The checks run in the order
 * of the spec (docs/superpowers/specs/2026-12-28-trusted-publishing-design.md, "The exchange") and
 * stop at the first refusal. The OIDC token's `jti` is consumed last, once every other check has
 * passed: a refused exchange leaves it usable.
 */
import { validateDeckId, validateHandle } from '../domain/handle'
import type { RecordId } from '../domain/model'
import { newPublishToken, SESSION_TOKEN_PREFIX, type TokenHasher } from '../domain/token'
import {
  checkPolicy,
  parseClaims,
  provenanceOf,
  type PolicyRefusal,
} from '../domain/trusted-publishing'
import type { GithubLinksStore, PublishCandidate } from './github-links'
import type { OidcVerifier, PublishSessionsStore } from './ports'
import { refused, type PublishResult } from './publish'

/** How long an `ens_` token publishes, in minutes: a large deck's media chunks with retries. */
export const SESSION_MINUTES = 60

/** Exchanges accepted per repository id: 60 per 10 minutes (per process, see rate-limit.ts). */
export const EXCHANGE_RATE = { limit: 60, windowMs: 10 * 60 * 1000 }

/** Seconds to wait when GitHub's keys could not be read. */
const UNAVAILABLE_RETRY_S = 30

export interface TrustedPublishingDeps {
  verifier: OidcVerifier
  links: Pick<GithubLinksStore, 'publishCandidates' | 'verifiedPublish' | 'knownRepository'>
  sessions: Pick<PublishSessionsStore, 'create'>
  random: (n: number) => Uint8Array
  hash: TokenHasher
  clock: () => Date
  /** Seconds to wait, or null when this repository id may exchange now (and the call counts). */
  rateLimit: (repositoryId: number) => number | null
  /**
   * One line per exchange, with the repository id and the deck at most: never the OIDC token, a
   * claim, the `ens_` token or its hash.
   */
  log: (message: string, data: Record<string, unknown>) => void
  /** The author space's full address, in English, given to a repository never linked yet. */
  authorSpaceUrl: string
}

export type ExchangeResult =
  | {
      httpStatus: 200
      body: { token: string; expiresAt: string; deck: string; repository: string }
    }
  | PublishResult

const REQUEST_MESSAGE = 'Send {"oidc": "<GitHub OIDC token>", "deck": "<deck id>"}.'

/** `<deck-id>` or `<handle>/<deck-id>`, exactly as the hub stores them; null otherwise. */
function parseDeckInput(deck: unknown): { handle: string | null; deckId: string } | null {
  if (typeof deck !== 'string') return null
  const parts = deck.split('/')
  if (parts.length > 2) return null
  const deckId = parts.at(-1) ?? ''
  if (!validateDeckId(deckId).ok) return null
  if (parts.length === 1) return { handle: null, deckId }
  const handle = parts[0] ?? ''
  const valid = validateHandle(handle)
  // No normalisation: the handle must be written as the hub shows it.
  if (!valid.ok || valid.value !== handle) return null
  return { handle, deckId }
}

const policyMessage = (
  refusal: PolicyRefusal,
  candidate: PublishCandidate,
  claims: { eventName: string; ref: string },
): string => {
  switch (refusal) {
    case 'owner':
      return 'The repository changed owner since it was linked: link it again from your author space.'
    case 'event':
      return `Only a push or a manual run (workflow_dispatch) can publish; this run is a ${claims.eventName}.`
    case 'branch':
      return `Only the branch ${candidate.link.publishBranch} can publish this deck; this run is on ${claims.ref}.`
    case 'workflow':
      return `Only the workflow .github/workflows/${candidate.link.publishWorkflow} can publish this deck.`
  }
}

/** Trades a verified GitHub Actions OIDC token for an `ens_` token publishing one deck. */
export async function exchangeOidcToken(
  deps: TrustedPublishingDeps,
  input: { oidc: unknown; deck: unknown },
): Promise<ExchangeResult> {
  const refuse = (
    result: PublishResult,
    data: { repositoryId?: number; deck?: RecordId | string } = {},
  ): PublishResult => {
    deps.log('publish_token_refused', {
      ...data,
      status: result.httpStatus,
      where: result.body.errors[0]?.where,
    })
    return result
  }

  const wanted = parseDeckInput(input.deck)
  if (typeof input.oidc !== 'string' || !wanted)
    return refuse(refused(400, [{ where: 'request', message: REQUEST_MESSAGE }]))
  const deckInput = input.deck as string

  const verdict = await deps.verifier.verify(input.oidc)
  if (!verdict.ok && verdict.reason === 'unavailable')
    return refuse(
      {
        ...refused(503, [
          { where: 'server', message: "GitHub's keys could not be read. Retry shortly." },
        ]),
        retryAfter: UNAVAILABLE_RETRY_S,
      },
      { deck: deckInput },
    )
  const claims = verdict.ok ? parseClaims(verdict.payload) : null
  if (!claims)
    return refuse(refused(401, [{ where: 'oidc', message: 'Invalid GitHub OIDC token.' }]), {
      deck: deckInput,
    })
  const { repositoryId } = claims

  const wait = deps.rateLimit(repositoryId)
  if (wait !== null)
    return refuse(
      {
        ...refused(429, [
          {
            where: 'rate',
            message: `Too many token requests for this repository. Retry in ${wait} s.`,
          },
        ]),
        retryAfter: wait,
      },
      { repositoryId, deck: deckInput },
    )

  const candidates = await deps.links.publishCandidates(repositoryId, wanted.deckId)
  const notLinked = async () =>
    // A repository Engrami never saw (a deck just created from the template): its own `where`,
    // which the Action reports as a warning without failing. A repository once linked keeps
    // `link`, an error: its link was removed, turned off or points to another deck id.
    (await deps.links.knownRepository(repositoryId))
      ? refuse(
          refused(403, [
            {
              where: 'link',
              message: `This repository is not linked to the deck ${deckInput} on Engrami: link it from your author space.`,
            },
          ]),
          { repositoryId, deck: deckInput },
        )
      : refuse(
          refused(403, [
            {
              where: 'new_repository',
              message: `This repository is not linked to Engrami yet. To publish it, link it from your author space: ${deps.authorSpaceUrl}`,
            },
          ]),
          { repositoryId, deck: deckInput },
        )
  let candidate: PublishCandidate | undefined
  if (wanted.handle === null) {
    if (candidates.length > 1) {
      const handles = [...new Set(candidates.map((c) => c.handle))].sort().join(', ')
      return refuse(
        refused(409, [
          {
            where: 'deck',
            message: `Several Engrami decks use this repository with the id ${wanted.deckId}: set the Action's deck input to <handle>/${wanted.deckId}, one of: ${handles}.`,
          },
        ]),
        { repositoryId, deck: deckInput },
      )
    }
    candidate = candidates[0]
  } else {
    candidate = candidates.find((c) => c.handle === wanted.handle)
  }
  if (!candidate) return await notLinked()
  const deck = candidate.deck

  const policy = checkPolicy(claims, {
    repositoryId: candidate.link.repositoryId,
    ownerId: candidate.link.ownerId,
    publishBranch: candidate.link.publishBranch,
    publishWorkflow: candidate.link.publishWorkflow,
  })
  if (policy)
    return refuse(
      refused(403, [{ where: policy, message: policyMessage(policy, candidate, claims) }]),
      {
        repositoryId,
        deck,
      },
    )
  if (candidate.status === 'hidden')
    return refuse(
      refused(410, [{ where: 'deck', message: 'This deck has been removed from the hub.' }]),
      { repositoryId, deck },
    )

  // Every check passed: only now is the OIDC token's `jti` consumed.
  const at = deps.clock()
  const expiresAt = new Date(at.getTime() + SESSION_MINUTES * 60_000)
  const minted = newPublishToken(deps.random, deps.hash, SESSION_TOKEN_PREFIX)
  const source = provenanceOf(claims)
  const created = await deps.sessions.create({
    deck,
    tokenHash: minted.hash,
    jti: claims.jti,
    expiresAt,
    source,
  })
  if (created === 'jti_used')
    return refuse(
      refused(401, [{ where: 'oidc', message: 'This GitHub OIDC token was already used.' }]),
      { repositoryId, deck },
    )

  const slash = claims.repository.indexOf('/')
  await deps.links.verifiedPublish(deck, at, {
    owner: claims.repository.slice(0, slash),
    name: claims.repository.slice(slash + 1),
    private: source.private,
  })
  deps.log('publish_token_issued', { repositoryId, deck })
  return {
    httpStatus: 200,
    body: {
      token: minted.token,
      expiresAt: expiresAt.toISOString(),
      deck: `${candidate.handle}/${wanted.deckId}`,
      repository: claims.repository,
    },
  }
}
