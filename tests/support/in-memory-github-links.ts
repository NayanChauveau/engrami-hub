import type {
  BrokenReason,
  DeckLink,
  GithubLinksStore,
  PendingPick,
  PickableRepository,
} from '../../src/modules/decks/application/github-links'

interface State {
  customer: number
  deck: number
  expiresAt: Date
  usedAt: Date | null
  pickedAt: Date | null
  repositories: PickableRepository[] | null
}

const EXPIRY_MS = 10 * 60 * 1000

/** The links store in memory, with the single use and the expiry of the Postgres one. */
export function inMemoryGithubLinks() {
  const links = new Map<number, DeckLink>()
  const states = new Map<string, State>()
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
  const store: GithubLinksStore & { states: Map<string, State>; links: Map<number, DeckLink> } = {
    states,
    links,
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
      links.set(deck, {
        deck,
        installation,
        repositoryId,
        owner,
        name,
        ownerId,
        defaultBranch,
        private: isPrivate,
        broken: null,
      })
    },
    remove: async (deck) => {
      links.delete(deck)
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
