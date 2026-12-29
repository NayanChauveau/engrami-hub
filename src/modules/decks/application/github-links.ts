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

export interface DeckLink extends RepositoryDetails {
  deck: RecordId
  installation: number
  repositoryId: number
  owner: string
  name: string
  broken: BrokenReason | null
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
  /** Which of these decks have a link (working or broken), for the author list's mark. */
  linked(decks: readonly RecordId[]): Promise<Set<RecordId>>
  /** Links the deck (replacing any link it had, which stops being broken). */
  save(link: Omit<DeckLink, 'broken'> & { linkedBy: RecordId; at: Date }): Promise<void>
  remove(deck: RecordId): Promise<void>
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
  ): Promise<DeckLink> => {
    await store.save({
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
      deck,
      installation: repository.installation,
      repositoryId: repository.id,
      owner: repository.owner,
      name: repository.name,
      ownerId: repository.ownerId,
      defaultBranch: repository.defaultBranch,
      private: repository.private,
      broken: null,
    }
  }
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

    /** The deck's link, for its author. */
    async linkOf(customer: RecordId, deck: RecordId): Promise<DeckLink | null> {
      await own(customer, deck)
      return store.forDeck(deck)
    },
  }
}
