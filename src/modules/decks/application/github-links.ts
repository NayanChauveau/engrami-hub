/**
 * Linking a deck to its GitHub repository (« Recevoir les corrections »): the author installs the
 * Engrami GitHub App, GitHub sends them back to the hub, which checks with GitHub that they are
 * administrator of the repository, then records "this deck → this repository". The state of the
 * round trip is random, bound to the customer and the deck, valid 10 minutes and single use; when
 * several repositories qualify, the list waits server-side on the state row for a second single
 * use (`pick`), never in an address.
 */
import { DecksError } from '../domain/errors'
import type { RecordId } from '../domain/model'
import type { DeckStatus } from '../domain/status'
import { isWorkflowFileName } from '../domain/trusted-publishing'
import type { GitHubLinking, RepositoryDetails } from './github'

/** Between the page's language and the token in the state sent to GitHub (base64url has no dot). */
const LOCALE_SEPARATOR = '.'

/**
 * The state GitHub sends back: the language of the page the author started from (`fr.<token>`),
 * so the callback, which has no path, answers in it, and the token. An older state has no language.
 */
export function splitLinkState(state: string): { locale: string | null; token: string } {
  const at = state.indexOf(LOCALE_SEPARATOR)
  return at < 0
    ? { locale: null, token: state }
    : { locale: state.slice(0, at), token: state.slice(at + 1) }
}

/** How long the author has to come back from GitHub, then to pick a repository. */
export const LINK_STATE_MINUTES = 10

export type BrokenReason = 'uninstalled' | 'issues_disabled'

/**
 * What the author chose for the link: receiving suggestions as issues, verified publishing from
 * GitHub and from which branch and workflow file. A new link (or one to another repository) has
 * publishing on and suggestions off, the repository's default branch and `deck.yml`; linking the
 * same repository again keeps them.
 */
export interface PublishSettings {
  publishing: boolean
  suggestions: boolean
  publishBranch: string
  publishWorkflow: string
  lastVerifiedPublishAt: Date | null
}

/** The workflow file a new link allows to publish (the template's). */
export const DEFAULT_PUBLISH_WORKFLOW = 'deck.yml'

/** The longest workflow file name a link takes. */
export const MAX_PUBLISH_WORKFLOW = 100
/** The longest branch name a link takes (Git's own limit on a ref's component is about the same). */
export const MAX_PUBLISH_BRANCH = 255

/** What the author may change of a link, from the author space; a key left out is unchanged. */
export interface SettingsChange {
  publishing?: boolean | undefined
  suggestions?: boolean | undefined
  publishBranch?: string | undefined
  publishWorkflow?: string | undefined
}

export type SettingsRefusal = 'invalid_branch' | 'invalid_workflow'
export type SettingsResult = { ok: true } | { ok: false; error: SettingsRefusal }

/** No whitespace, no control character (C0, DEL, C1) anywhere in a branch name. */
const SPACE_OR_CONTROL = /[\s\p{Cc}]/u

/**
 * A branch as the author types it, compared by the policy with `refs/heads/<branch>`: 1 to 255
 * characters, no whitespace or control character, and not a full ref (`refs/...`).
 */
export const isPublishBranch = (branch: string): boolean =>
  branch.length >= 1 &&
  branch.length <= MAX_PUBLISH_BRANCH &&
  !SPACE_OR_CONTROL.test(branch) &&
  !branch.startsWith('refs/')

/** A workflow file name of `.github/workflows/`: `isWorkflowFileName`, 100 characters at most. */
export const isPublishWorkflow = (name: string): boolean =>
  name.length <= MAX_PUBLISH_WORKFLOW && isWorkflowFileName(name)

export interface DeckLink extends RepositoryDetails, PublishSettings {
  deck: RecordId
  installation: number
  repositoryId: number
  owner: string
  name: string
  broken: BrokenReason | null
}

/** A link that may publish a deck: its deck, the deck's author handle and status. */
export interface PublishCandidate {
  deck: RecordId
  handle: string
  status: DeckStatus
  link: DeckLink
}

/** A repository the author may pick: where they are administrator, among the App's installation. */
export interface PickableRepository extends RepositoryDetails {
  id: number
  owner: string
  name: string
  /** The installation that gives access to it. */
  installation: number
}

export interface PendingPick {
  deck: RecordId
  repositories: PickableRepository[]
}

export interface GithubLinksStore {
  forDeck(deck: RecordId): Promise<DeckLink | null>
  /** Which of these decks have a link (working or broken). */
  linked(decks: readonly RecordId[]): Promise<Set<RecordId>>
  /**
   * Links the deck (replacing any link it had, which stops being broken), and returns the link.
   * The same repository id keeps the link's settings; a new link or another repository gets the
   * defaults (`publishing` on, `suggestions` off, the default branch, `deck.yml`), and the deck's
   * publish sessions are revoked (they were opened for the other repository).
   */
  save(
    link: Omit<DeckLink, 'broken' | keyof PublishSettings> & { linkedBy: RecordId; at: Date },
  ): Promise<DeckLink>
  /** Deletes the link and revokes the deck's publish sessions. */
  remove(deck: RecordId): Promise<void>
  /**
   * Whether this repository id was ever seen by Engrami: a link (of any deck, publishing on or
   * off, broken or not), or a version a verified publish built from it (kept after an unlink).
   */
  knownRepository(repositoryId: number): Promise<boolean>
  /** The links of that repository id with `publishing` on whose deck's `deckId` is `deckId`. */
  publishCandidates(repositoryId: number, deckId: string): Promise<PublishCandidate[]>
  /**
   * Changes the given settings of the deck's link (none: nothing changes). Turning `publishing`
   * off revokes the deck's publish sessions.
   */
  updateSettings(
    deck: RecordId,
    settings: Partial<Omit<PublishSettings, 'lastVerifiedPublishAt'>>,
  ): Promise<void>
  /** A verified publish happened: its time, and the repository's name and privacy it saw. */
  verifiedPublish(
    deck: RecordId,
    at: Date,
    seen: { owner: string; name: string; private: boolean },
  ): Promise<void>
  markBroken(deck: RecordId, reason: BrokenReason): Promise<void>
  /** The repository's current owner and name, and whichever details the answer carried. */
  refreshName(
    deck: RecordId,
    owner: string,
    name: string,
    details?: Partial<RepositoryDetails>,
  ): Promise<void>
  /** A new state for this round trip: the token (only its hash is kept). */
  newState(customer: RecordId, deck: RecordId, at: Date): Promise<string>
  /** Uses the state of the callback once: its deck, or null (unknown, other customer, expired, used). */
  takeState(state: string, customer: RecordId, at: Date): Promise<RecordId | null>
  /** Keeps the repositories to pick from on the state row used by the callback. */
  keepRepositories(state: string, repositories: PickableRepository[]): Promise<void>
  /** What waits for a pick (state used by the callback, not picked, not expired), without using it. */
  pending(state: string, customer: RecordId, at: Date): Promise<PendingPick | null>
  /** Uses the pick once: what `pending` shows, or null. */
  takePick(state: string, customer: RecordId, at: Date): Promise<PendingPick | null>
}

export interface GithubLinksDeps {
  store: GithubLinksStore
  github: GitHubLinking
  /** The `customers` id of the deck's author, or null. */
  owner(deck: RecordId): Promise<RecordId | null>
  now(): Date
}

export type CallbackError = 'state' | 'denied' | 'no_admin_repository' | 'unavailable'
/** `deck` of an error: the deck of the state, to send the author back to its page (null: no valid state). */
export type CallbackResult =
  { linked: DeckLink } | { pick: PendingPick } | { error: CallbackError; deck: RecordId | null }

export type PickResult = { linked: DeckLink } | { error: 'state' | 'repository' }

export function githubLinksUseCases(deps: GithubLinksDeps) {
  const { store } = deps
  /** The deck must be the customer's: `not_found` otherwise (it does not tell who owns it). */
  const own = async (customer: RecordId, deck: RecordId) => {
    if ((await deps.owner(deck)) !== customer) throw new DecksError('not_found')
  }
  const link = async (
    customer: RecordId,
    deck: RecordId,
    repository: PickableRepository,
    at: Date,
  ): Promise<DeckLink> =>
    store.save({
      deck,
      installation: repository.installation,
      repositoryId: repository.id,
      owner: repository.owner,
      name: repository.name,
      ownerId: repository.ownerId,
      defaultBranch: repository.defaultBranch,
      private: repository.private,
      linkedBy: customer,
      at,
    })
  return {
    /** The address to send the author to: GitHub's installation page, or only its authorization. */
    async start(
      customer: RecordId,
      deck: RecordId,
      method: 'install' | 'oauth' = 'install',
      locale?: string,
    ): Promise<string> {
      await own(customer, deck)
      const token = await store.newState(customer, deck, deps.now())
      const state = locale ? `${locale}${LOCALE_SEPARATOR}${token}` : token
      return method === 'oauth' ? deps.github.oauthUrl(state) : deps.github.installUrl(state)
    },

    async callback(
      customer: RecordId,
      input: { code: string; installation: number | null; state: string },
    ): Promise<CallbackResult> {
      const at = deps.now()
      const deck = await store.takeState(input.state, customer, at)
      if (deck === null || (await deps.owner(deck)) !== customer)
        return { error: 'state', deck: null }
      const listed = await deps.github.userRepositories(input.code, input.installation)
      if (!listed.ok) return { error: listed.error, deck }
      const repositories = listed.repositories
        .filter((repository) => repository.admin)
        .map(({ id, owner, name, installation, ownerId, defaultBranch, private: isPrivate }) => ({
          id,
          owner,
          name,
          installation,
          ownerId,
          defaultBranch,
          private: isPrivate,
        }))
      const [only, ...others] = repositories
      if (!only) return { error: 'no_admin_repository', deck }
      if (others.length === 0) return { linked: await link(customer, deck, only, at) }
      await store.keepRepositories(input.state, repositories)
      return { pick: { deck, repositories } }
    },

    /** The repositories waiting for the author's pick, to show them. */
    pending: (customer: RecordId, state: string) => store.pending(state, customer, deps.now()),

    async pick(
      customer: RecordId,
      deck: RecordId,
      repositoryId: number,
      state: string,
    ): Promise<PickResult> {
      const at = deps.now()
      const waiting = await store.takePick(state, customer, at)
      if (waiting?.deck !== deck || (await deps.owner(deck)) !== customer) return { error: 'state' }
      const chosen = waiting.repositories.find((repository) => repository.id === repositoryId)
      if (!chosen) return { error: 'repository' }
      return { linked: await link(customer, deck, chosen, at) }
    },

    async unlink(customer: RecordId, deck: RecordId): Promise<void> {
      await own(customer, deck)
      await store.remove(deck)
    },

    /**
     * Changes the settings of the deck's link, for its author (`not_found` otherwise). A branch or
     * workflow file that is not valid refuses the whole change. Turning publishing off revokes the
     * deck's publish sessions (the store does); changing the branch or the workflow does not: the
     * sessions already opened expire within 60 minutes.
     */
    async updateSettings(
      customer: RecordId,
      deck: RecordId,
      change: SettingsChange,
    ): Promise<SettingsResult> {
      await own(customer, deck)
      const { publishing, suggestions, publishBranch, publishWorkflow } = change
      if (publishBranch !== undefined && !isPublishBranch(publishBranch))
        return { ok: false, error: 'invalid_branch' }
      if (publishWorkflow !== undefined && !isPublishWorkflow(publishWorkflow))
        return { ok: false, error: 'invalid_workflow' }
      // Only the keys given: an explicit `undefined` would otherwise reach the store.
      await store.updateSettings(deck, {
        ...(publishing === undefined ? {} : { publishing }),
        ...(suggestions === undefined ? {} : { suggestions }),
        ...(publishBranch === undefined ? {} : { publishBranch }),
        ...(publishWorkflow === undefined ? {} : { publishWorkflow }),
      })
      return { ok: true }
    },

    /** The deck's link, for its author. */
    async linkOf(customer: RecordId, deck: RecordId): Promise<DeckLink | null> {
      await own(customer, deck)
      return store.forDeck(deck)
    },
  }
}
