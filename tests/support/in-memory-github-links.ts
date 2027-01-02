import {
  DEFAULT_PUBLISH_WORKFLOW,
  type BrokenReason,
  type DeckLink,
  type GithubLinksStore,
  type PendingPick,
  type PickableRepository,
} from '../../src/modules/decks/application/github-links'
import type { DeckStatus } from '../../src/modules/decks/domain/status'

interface State {
  customer: number
  deck: number
  expiresAt: Date
  usedAt: Date | null
  pickedAt: Date | null
  repositories: PickableRepository[] | null
}

const EXPIRY_MS = 10 * 60 * 1000

/** What `publishCandidates` joins: a deck's `deckId`, its author's handle and its status. */
interface DeckFacts {
  deckId: string
  handle: string
  status: DeckStatus
}

/**
 * The links store in memory, with the single use and the expiry of the Postgres one, and its
 * settings kept when the same repository is linked again. `decks` stands for the decks table.
 */
export function inMemoryGithubLinks() {
  const links = new Map<number, DeckLink>()
  const decks = new Map<number, DeckFacts>()
  const states = new Map<string, State>()
  /** Repository ids a verified version was built from (the versions table), kept after an unlink. */
  const published = new Set<number>()
  let counter = 0
  const live = (state: State | undefined, customer: number, at: Date): state is State =>
    state?.customer === customer && state.expiresAt.getTime() > at.getTime()
  const waiting = (state: State | undefined, customer: number, at: Date): PendingPick | null =>
    live(state, customer, at) &&
    state.usedAt !== null &&
    state.pickedAt === null &&
    state.repositories
      ? {
          deck: state.deck,
          repositories: state.repositories.map((repository) => ({ ...repository })),
        }
      : null
  const store: GithubLinksStore & {
    states: Map<string, State>
    links: Map<number, DeckLink>
    decks: Map<number, DeckFacts>
    published: Set<number>
  } = {
    states,
    links,
    decks,
    published,
    forDeck: async (deck) => links.get(deck) ?? null,
    linked: async (decks) => new Set(decks.filter((deck) => links.has(deck))),
    save: async ({
      deck,
      installation,
      repositoryId,
      owner,
      name,
      ownerId,
      defaultBranch,
      private: isPrivate,
    }) => {
      const before = links.get(deck)
      const settings =
        before?.repositoryId === repositoryId
          ? {
              publishing: before.publishing,
              suggestions: before.suggestions,
              publishBranch: before.publishBranch,
              publishWorkflow: before.publishWorkflow,
              lastVerifiedPublishAt: before.lastVerifiedPublishAt,
            }
          : {
              publishing: true,
              suggestions: false,
              publishBranch: defaultBranch,
              publishWorkflow: DEFAULT_PUBLISH_WORKFLOW,
              lastVerifiedPublishAt: null,
            }
      const link: DeckLink = {
        deck,
        installation,
        repositoryId,
        owner,
        name,
        ownerId,
        defaultBranch,
        private: isPrivate,
        broken: null,
        ...settings,
      }
      links.set(deck, link)
      return { ...link }
    },
    remove: async (deck) => {
      links.delete(deck)
    },
    knownRepository: async (repositoryId) =>
      published.has(repositoryId) ||
      [...links.values()].some((link) => link.repositoryId === repositoryId),
    publishCandidates: async (repositoryId, deckId) =>
      [...links.values()].flatMap((link) => {
        const facts = decks.get(link.deck)
        return link.repositoryId === repositoryId && link.publishing && facts?.deckId === deckId
          ? [{ deck: link.deck, handle: facts.handle, status: facts.status, link: { ...link } }]
          : []
      }),
    updateSettings: async (deck, settings) => {
      const link = links.get(deck)
      if (link) Object.assign(link, settings)
    },
    verifiedPublish: async (deck, at, seen) => {
      const link = links.get(deck)
      if (link) {
        Object.assign(link, { lastVerifiedPublishAt: at, ...seen })
        published.add(link.repositoryId)
      }
    },
    markBroken: async (deck, reason: BrokenReason) => {
      const link = links.get(deck)
      if (link) link.broken = reason
    },
    refreshName: async (deck, owner, name, details = {}) => {
      const link = links.get(deck)
      if (link) Object.assign(link, { owner, name }, details)
    },
    newState: async (customer, deck, at) => {
      const token = `state-${String(++counter)}`
      states.set(token, {
        customer,
        deck,
        expiresAt: new Date(at.getTime() + EXPIRY_MS),
        usedAt: null,
        pickedAt: null,
        repositories: null,
      })
      return token
    },
    takeState: async (token, customer, at) => {
      const state = states.get(token)
      if (!live(state, customer, at) || state.usedAt !== null) return null
      state.usedAt = at
      return state.deck
    },
    keepRepositories: async (token, repositories) => {
      const state = states.get(token)
      if (state) state.repositories = repositories
    },
    pending: async (token, customer, at) => waiting(states.get(token), customer, at),
    takePick: async (token, customer, at) => {
      const state = states.get(token)
      const found = waiting(state, customer, at)
      if (found && state) state.pickedAt = at
      return found
    },
  }
  return store
}
