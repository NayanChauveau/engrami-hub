import type {
  ShownTag,
  Tag,
  TaggedDeck,
  TagSource,
  TagsStore,
} from '../../src/modules/decks/application/ports'
import { DecksError } from '../../src/modules/decks/domain/errors'
import type { TagSlug } from '../../src/modules/decks/domain/tags'

interface Row {
  id: number
  slug: TagSlug
  label: string
  bannedAt: Date | null
  mergedInto: number | null
}

/** The tags store in memory, with the rules of the Postgres one (unique rows, the cap, merging). */
export function inMemoryTagsStore() {
  const tags: Row[] = []
  const decks = new Map<string, TaggedDeck & { key: string }>()
  const follows = new Set<string>()
  let shown: { deck: number; tag: number; source: TagSource }[] = []
  let proposals: { deck: number; tag: number; customer: number }[] = []
  let blocks: { deck: number; tag: number }[] = []
  const view = (row: Row): Tag => ({
    id: row.id,
    slug: row.slug,
    label: row.label,
    bannedAt: row.bannedAt,
  })
  const byId = (id: number): Row => {
    const row = tags.find((tag) => tag.id === id)
    if (!row) throw new Error(`no tag ${id}`)
    return row
  }
  const follow = (row: Row): Row => (row.mergedInto === null ? row : follow(byId(row.mergedInto)))

  const store: TagsStore & {
    addDeck(deck: TaggedDeck & { handle: string; deckId: string }): void
    follow(customerId: number, deck: number): void
    setStatus(deck: number, status: TaggedDeck['status']): void
    /** The deck's shown tags as `slug:source`, sorted. */
    dump(deck: number): string[]
    proposalCount(deck: number): number
  } = {
    addDeck: ({ handle, deckId, ...deck }) => {
      decks.set(`${handle}/${deckId}`, { ...deck, key: `${handle}/${deckId}` })
    },
    follow: (customerId, deck) => {
      follows.add(`${customerId}:${deck}`)
    },
    setStatus: (deck, status) => {
      for (const [key, one] of decks) if (one.id === deck) decks.set(key, { ...one, status })
    },
    dump: (deck) =>
      shown
        .filter((row) => row.deck === deck)
        .map((row) => `${byId(row.tag).slug}:${row.source}`)
        .sort(),
    proposalCount: (deck) => proposals.filter((row) => row.deck === deck).length,
    deckByPath: async (handle, deckId) => {
      const found = decks.get(`${handle}/${deckId}`)
      return found ? { id: found.id, status: found.status, ownerId: found.ownerId } : null
    },
    isFollower: async (customerId, deck) => follows.has(`${customerId}:${deck}`),
    resolve: async (slug) => {
      const row = tags.find((tag) => tag.slug === slug)
      return row ? { ...view(follow(row)), bannedAt: row.bannedAt ?? follow(row).bannedAt } : null
    },
    own: async (slug) => {
      const row = tags.find((tag) => tag.slug === slug)
      return row ? { ...view(row), mergedInto: row.mergedInto } : null
    },
    ensure: async (slug, label) => {
      let row = tags.find((tag) => tag.slug === slug)
      if (!row) {
        row = { id: tags.length + 1, slug, label, bannedAt: null, mergedInto: null }
        tags.push(row)
      }
      return { ...view(follow(row)), bannedAt: row.bannedAt ?? follow(row).bannedAt }
    },
    // Like Postgres: a merged tag's rows show as the target (once, the author's first), a banned
    // tag's rows not at all.
    shownTags: async (deck): Promise<ShownTag[]> =>
      shown
        .filter((row) => row.deck === deck)
        .map((row) => ({ tag: view(follow(byId(row.tag))), source: row.source }))
        .filter((one) => one.tag.bannedAt === null)
        .sort((a, b) => Number(b.source === 'author') - Number(a.source === 'author'))
        .filter((one, n, all) => all.findIndex((other) => other.tag.id === one.tag.id) === n)
        .sort(
          (a, b) =>
            Number(b.source === 'author') - Number(a.source === 'author') ||
            a.tag.label.localeCompare(b.tag.label),
        ),
    setAuthorTags: async (deck, wanted, max) => {
      const kept = shown.filter(
        (row) =>
          row.deck === deck && !wanted.some((tag) => tag.id === row.tag) && row.source !== 'author',
      )
      if (kept.length + wanted.length > max) return false
      shown = shown.filter(
        (row) =>
          row.deck !== deck || row.source !== 'author' || wanted.some((tag) => tag.id === row.tag),
      )
      for (const tag of wanted) {
        const existing = shown.find((row) => row.deck === deck && row.tag === tag.id)
        if (existing) existing.source = 'author'
        else shown.push({ deck, tag: tag.id, source: 'author' })
        blocks = blocks.filter((block) => !(block.deck === deck && block.tag === tag.id))
        proposals = proposals.filter((one) => !(one.deck === deck && one.tag === tag.id))
      }
      return true
    },
    waitingProposals: async (deck, min) => {
      const order = [...new Set(proposals.filter((p) => p.deck === deck).map((p) => p.tag))]
      return order
        .filter((tag) => proposals.filter((p) => p.deck === deck && p.tag === tag).length >= min)
        .map((tag) => view(byId(tag)))
    },
    addCommunityTag: async (deck, tag, max) => {
      if (!shown.some((row) => row.deck === deck && row.tag === tag)) {
        if (shown.filter((row) => row.deck === deck).length >= max) return false
        shown.push({ deck, tag, source: 'community' })
      }
      proposals = proposals.filter((one) => !(one.deck === deck && one.tag === tag))
      return true
    },
    removeShown: async (deck, tag) => {
      const before = shown.length
      shown = shown.filter(
        (row) => !(row.deck === deck && (row.tag === tag || byId(row.tag).mergedInto === tag)),
      )
      return shown.length < before
    },
    block: async (deck, tag) => {
      if (!blocks.some((row) => row.deck === deck && row.tag === tag)) blocks.push({ deck, tag })
      proposals = proposals.filter((one) => !(one.deck === deck && one.tag === tag))
    },
    isBlocked: async (deck, tag) => blocks.some((row) => row.deck === deck && row.tag === tag),
    propose: async (deck, tag, customer) => {
      if (shown.some((row) => row.deck === deck && row.tag === tag)) return 'shown'
      if (blocks.some((row) => row.deck === deck && row.tag === tag)) return 'blocked'
      if (!proposals.some((p) => p.deck === deck && p.tag === tag && p.customer === customer))
        proposals.push({ deck, tag, customer })
      return 'proposed'
    },
    withdraw: async (deck, tag, customer) => {
      proposals = proposals.filter(
        (p) => !(p.deck === deck && p.tag === tag && p.customer === customer),
      )
    },
    proposers: async (deck, tag) =>
      proposals.filter((p) => p.deck === deck && p.tag === tag).length,
    proposedBy: async (deck, customer) =>
      proposals.filter((p) => p.deck === deck && p.customer === customer).map((p) => p.tag),
    clearProposals: async (deck, tag) => {
      proposals = proposals.filter((p) => !(p.deck === deck && p.tag === tag))
    },
    proposalsOf: async (deck) => {
      const counts = new Map<number, number>()
      for (const p of proposals)
        if (p.deck === deck) counts.set(p.tag, (counts.get(p.tag) ?? 0) + 1)
      return [...counts]
        .map(([tag, count]) => ({ tag: view(byId(tag)), proposers: count }))
        .sort((a, b) => b.proposers - a.proposers)
    },
    recordMerge: async (from, into) => {
      if (byId(from).mergedInto !== null || byId(into).mergedInto !== null || byId(into).bannedAt)
        throw new DecksError('invalid_tags')
      for (const row of tags) if (row.mergedInto === from) row.mergedInto = into
      byId(from).mergedInto = into
    },
    recordBan: async (tag) => {
      byId(tag).bannedAt ??= new Date(0)
    },
    rewriteBatch: async (from, limit) => {
      const row = byId(from)
      if (row.mergedInto === null && row.bannedAt === null) return []
      const target = row.mergedInto === null ? null : follow(row)
      const into = target?.bannedAt === null ? target.id : null
      const held = [
        ...shown.filter((r) => r.tag === from),
        ...proposals.filter((r) => r.tag === from),
        ...(row.mergedInto === null ? [] : blocks.filter((r) => r.tag === from)),
      ].map((r) => r.deck)
      const decks = [...new Set(held)].sort((a, b) => a - b).slice(0, limit)
      const inBatch = (r: { deck: number; tag: number }) => r.tag === from && decks.includes(r.deck)
      if (into !== null) {
        for (const r of shown.filter(inBatch)) {
          const kept = shown.find((q) => q.deck === r.deck && q.tag === into)
          if (kept) {
            if (r.source === 'author') kept.source = 'author'
          } else shown.push({ deck: r.deck, tag: into, source: r.source })
        }
        for (const p of proposals.filter(inBatch))
          if (
            !proposals.some((q) => q.deck === p.deck && q.tag === into && q.customer === p.customer)
          )
            proposals.push({ ...p, tag: into })
        for (const b of blocks.filter(inBatch))
          if (!blocks.some((q) => q.deck === b.deck && q.tag === into))
            blocks.push({ deck: b.deck, tag: into })
        const settled = (deck: number) =>
          shown.some((q) => q.deck === deck && q.tag === into) ||
          blocks.some((q) => q.deck === deck && q.tag === into)
        proposals = proposals.filter(
          (p) => !(p.tag === into && decks.includes(p.deck) && settled(p.deck)),
        )
      }
      shown = shown.filter((r) => !inBatch(r))
      proposals = proposals.filter((r) => !inBatch(r))
      if (row.mergedInto !== null) blocks = blocks.filter((r) => !inBatch(r))
      return decks
    },
    // Like Postgres: only words some deck shows (the catalogue's counts stand for that there).
    autocomplete: async (prefix, limit) =>
      tags
        .filter(
          (row) =>
            row.slug.startsWith(prefix) &&
            !row.mergedInto &&
            !row.bannedAt &&
            shown.some((one) => one.tag === row.id),
        )
        .slice(0, limit)
        .map(view),
  }
  return store
}

/** The tags the decks created by tests carry (a deck needs 1 to 5). */
export const TEST_TAGS = ['Test']

/** What `DecksDeps` needs besides the decks store: tags in memory and a catalogue index that notes. */
export function taggingDeps() {
  return {
    tags: inMemoryTagsStore(),
    index: { upsertDeck: (): Promise<void> => Promise.resolve() },
  }
}
