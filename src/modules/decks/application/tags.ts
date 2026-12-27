import { DecksError } from '../domain/errors'
import { validateDeckId } from '../domain/handle'
import type { Deck, RecordId } from '../domain/model'
import { foldSearch } from '../domain/search'
import {
  AUTO_SHOW_THRESHOLD,
  MAX_PROPOSALS_PER_DECK,
  MAX_SHOWN_TAGS,
  MIN_AUTHOR_TAGS,
  proposalOutcome,
  tagSlug,
  validateAuthorTags,
  type TagSlug,
} from '../domain/tags'
import type { CatalogueWrites } from './catalogue-index'
import type { DecksStore, ShownTag, Tag, TagSource, TagsStore } from './ports'

export interface TagsDeps {
  store: TagsStore
  decks: DecksStore
  index: CatalogueWrites
  /** Counts one tag proposal of the customer: null if allowed, else the seconds to wait. */
  proposalRate: (customerId: RecordId) => number | null
  /**
   * Queues the background rewrite of a merged or banned tag's decks (`rewriteBatch` until none is
   * left), with the change that decided it.
   */
  queueRewrite: (tag: RecordId) => Promise<void>
}

/** Proposals accepted per customer: 20 per hour (per process, see rate-limit.ts). */
export const PROPOSAL_RATE = { limit: 20, windowMs: 60 * 60 * 1000 }

/** What a proposal did: the tag is `shown` on the deck now, or waits (`pending`). */
export type ProposalResult = 'shown' | 'pending'

/** A tag as a page shows it. */
export interface TagLink {
  slug: TagSlug
  label: string
}

/**
 * The tags of a deck page, and what the visitor may do with them: a signed-out `visitor` and a
 * `reader` who follows none of its editions only see them; a `follower` (not the author) sees
 * their own pending proposals and whether they may make another (`room`); the `author` sees every
 * pending proposal, most proposed first.
 */
export interface DeckPageTags {
  shown: (TagLink & { source: TagSource })[]
  viewer:
    | { role: 'visitor' }
    | { role: 'reader' }
    | { role: 'follower'; mine: TagLink[]; room: boolean }
    | { role: 'author'; proposals: (TagLink & { proposers: number })[] }
}

interface AuthorTagLabel {
  slug: TagSlug
  label: string
}

/** The labels as typed, trimmed, keyed by slug (the first spelling of a slug wins). */
function labelled(labels: readonly string[]): AuthorTagLabel[] {
  const seen = new Map<TagSlug, string>()
  for (const label of labels) {
    const slug = tagSlug(label)
    if (slug.ok && !seen.has(slug.value)) seen.set(slug.value, label.trim().replace(/\s+/g, ' '))
  }
  return [...seen].map(([slug, label]) => ({ slug, label }))
}

/**
 * The tags the author puts on a deck: 1 to 5, each reusing the existing tag of its slug (or its
 * merge target). Returns the tags, in the order given, with duplicates (after merging) removed.
 * `invalid_tags` for a bad count or label, `tag_banned` for a banned one.
 */
export async function resolveAuthorTags(
  store: TagsStore,
  labels: readonly string[],
): Promise<Tag[]> {
  if (!Array.isArray(labels) || labels.some((label) => typeof label !== 'string'))
    throw new DecksError('invalid_tags')
  const valid = validateAuthorTags(labels)
  if (!valid.ok) throw new DecksError('invalid_tags')
  const tags: Tag[] = []
  for (const { slug, label } of labelled(labels)) {
    const tag = await store.ensure(slug, label)
    if (tag.bannedAt) throw new DecksError('tag_banned')
    if (!tags.some((other) => other.id === tag.id)) tags.push(tag)
  }
  return tags
}

/**
 * Tags on decks: the author's own (1 to 5), what followers propose (shown on the author's word, or
 * once 3 followers agree), and what administrators merge, ban or remove. Every change refreshes
 * the deck's catalogue row.
 */
export function tagsUseCases(deps: TagsDeps) {
  const { store, decks, index } = deps

  const ownDeck = async (customerId: RecordId, deckId: string): Promise<Deck> => {
    const author = await decks.authorOfCustomer(customerId)
    const valid = validateDeckId(deckId)
    const deck = author && valid.ok ? await decks.deckOf(author.id, valid.value) : null
    if (!deck) throw new DecksError('not_found')
    return deck
  }
  const known = async (slug: unknown): Promise<Tag> => {
    const parsed = typeof slug === 'string' ? tagSlug(slug) : null
    const tag = parsed?.ok ? await store.resolve(parsed.value) : null
    if (!tag) throw new DecksError('not_found')
    return tag
  }
  /** The row of the slug itself, never its merge target: what an administrator moderates. */
  const own = async (slug: unknown) => {
    const parsed = typeof slug === 'string' ? tagSlug(slug) : null
    const tag = parsed?.ok ? await store.own(parsed.value) : null
    if (!tag) throw new DecksError('not_found')
    return tag
  }
  const moderated = (moderator: boolean) => {
    if (!moderator) throw new DecksError('forbidden')
  }
  /**
   * Shows the deck's waiting tags that already have enough proposers, earliest first, while it
   * has room (a deck with no author has nobody else to make the room count).
   */
  const promote = async (deck: RecordId): Promise<void> => {
    for (const tag of await store.waitingProposals(deck, AUTO_SHOW_THRESHOLD)) {
      if (tag.bannedAt || (await store.isBlocked(deck, tag.id))) continue
      if (!(await store.addCommunityTag(deck, tag.id, MAX_SHOWN_TAGS))) return
    }
  }
  const refresh = async (decksChanged: readonly RecordId[]) => {
    for (const deck of decksChanged) {
      await promote(deck)
      await index.upsertDeck(deck)
    }
  }
  const authorCount = (shown: readonly ShownTag[]) =>
    shown.filter((one) => one.source === 'author').length

  return {
    /** Replaces the author's tags (1 to 5); community tags stay, within the cap of 10 in all. */
    async setAuthorTags(
      customerId: RecordId,
      deckId: string,
      labels: readonly string[],
    ): Promise<ShownTag[]> {
      const deck = await ownDeck(customerId, deckId)
      const tags = await resolveAuthorTags(store, labels)
      if (!(await store.setAuthorTags(deck.id, tags, MAX_SHOWN_TAGS)))
        throw new DecksError('tags_full')
      await refresh([deck.id])
      return store.shownTags(deck.id)
    },

    /**
     * A follower's proposal of a tag for an approved deck (idempotent). Up to 3 per deck and 20
     * per hour; the tag shows by itself when 3 followers propose it, if the deck has room.
     */
    async propose(
      customerId: RecordId,
      handle: string,
      deckId: string,
      label: string,
    ): Promise<ProposalResult> {
      const deck = typeof handle === 'string' ? await store.deckByPath(handle, deckId) : null
      if (deck?.status !== 'approved') throw new DecksError('not_found')
      if (deck.ownerId === customerId) throw new DecksError('own_deck')
      if (!(await store.isFollower(customerId, deck.id))) throw new DecksError('not_following')
      const slug = typeof label === 'string' ? tagSlug(label) : null
      if (!slug?.ok) throw new DecksError('invalid_tags')
      // Everything that refuses comes before the rate-limit slot is spent and a tag row is made.
      const existing = await store.resolve(slug.value)
      const shown = await store.shownTags(deck.id)
      const alreadyShown = existing !== null && shown.some((one) => one.tag.id === existing.id)
      if (existing?.bannedAt) throw new DecksError('tag_banned')
      if (alreadyShown) return 'shown'
      const blocked = existing !== null && (await store.isBlocked(deck.id, existing.id))
      if (blocked) throw new DecksError('tag_blocked')
      const mine = await store.proposedBy(deck.id, customerId)
      const repeated = existing !== null && mine.includes(existing.id)
      if (!repeated && mine.length >= MAX_PROPOSALS_PER_DECK) throw new DecksError('proposal_limit')
      if (!repeated && deps.proposalRate(customerId) !== null) throw new DecksError('rate_limited')
      const tag = existing ?? (await store.ensure(slug.value, label.trim().replace(/\s+/g, ' ')))
      // Checked again under the deck's lock: another follower may have shown the tag (or the
      // author blocked it) since the reads above.
      const recorded = await store.propose(deck.id, tag.id, customerId)
      if (recorded === 'shown') return 'shown'
      if (recorded === 'blocked') throw new DecksError('tag_blocked')
      const outcome = proposalOutcome({
        proposers: await store.proposers(deck.id, tag.id),
        blocked,
        banned: false,
        shownCount: shown.length,
        alreadyShown,
      })
      if (outcome !== 'show' || !(await store.addCommunityTag(deck.id, tag.id, MAX_SHOWN_TAGS)))
        return 'pending'
      await index.upsertDeck(deck.id)
      return 'shown'
    },

    /** A follower withdraws their own proposal. */
    async withdraw(
      customerId: RecordId,
      handle: string,
      deckId: string,
      slug: string,
    ): Promise<void> {
      const deck = await store.deckByPath(handle, deckId)
      if (!deck) throw new DecksError('not_found')
      const tag = await known(slug)
      await store.withdraw(deck.id, tag.id, customerId)
    },

    /** The shown tags of one of the author's decks (author's first), for the author space. */
    async tagsOf(customerId: RecordId, deckId: string): Promise<ShownTag[]> {
      return store.shownTags((await ownDeck(customerId, deckId)).id)
    },

    /** The tags of the deck at `/d/<handle>/<deckId>` for its page (null: no such deck). */
    async deckPageTags(
      viewer: RecordId | null,
      handle: string,
      deckId: string,
    ): Promise<DeckPageTags | null> {
      const deck = await store.deckByPath(handle, deckId)
      if (!deck) return null
      const link = (tag: Tag): TagLink => ({ slug: tag.slug, label: tag.label })
      const shown = (await store.shownTags(deck.id)).map((one) => ({
        ...link(one.tag),
        source: one.source,
      }))
      if (viewer === null) return { shown, viewer: { role: 'visitor' } }
      if (viewer === deck.ownerId) {
        const proposals = (await store.proposalsOf(deck.id)).map((one) => ({
          ...link(one.tag),
          proposers: one.proposers,
        }))
        return { shown, viewer: { role: 'author', proposals } }
      }
      if (deck.status !== 'approved' || !(await store.isFollower(viewer, deck.id)))
        return { shown, viewer: { role: 'reader' } }
      const ids = await store.proposedBy(deck.id, viewer)
      const mine = (await store.proposalsOf(deck.id))
        .filter((one) => ids.includes(one.tag.id))
        .map((one) => link(one.tag))
      return {
        shown,
        viewer: { role: 'follower', mine, room: ids.length < MAX_PROPOSALS_PER_DECK },
      }
    },

    /** The tags proposed for one of the author's decks, most proposed first. */
    async proposalsOf(customerId: RecordId, deckId: string) {
      return store.proposalsOf((await ownDeck(customerId, deckId)).id)
    },

    /** The author shows a proposed tag, if the deck has room (`tags_full` otherwise). */
    async accept(customerId: RecordId, deckId: string, slug: string): Promise<void> {
      const deck = await ownDeck(customerId, deckId)
      const tag = await known(slug)
      if (tag.bannedAt) throw new DecksError('tag_banned')
      // Only what followers proposed: otherwise the author's 1 to 5 would be a loophole.
      if ((await store.proposers(deck.id, tag.id)) === 0) throw new DecksError('not_found')
      if (!(await store.addCommunityTag(deck.id, tag.id, MAX_SHOWN_TAGS)))
        throw new DecksError('tags_full')
      await index.upsertDeck(deck.id)
    },

    /** The author refuses a proposed tag, and optionally blocks it for this deck. */
    async reject(
      customerId: RecordId,
      deckId: string,
      slug: string,
      options: { block: boolean },
    ): Promise<void> {
      const deck = await ownDeck(customerId, deckId)
      const tag = await known(slug)
      await store.clearProposals(deck.id, tag.id)
      if (options.block) await store.block(deck.id, tag.id)
    },

    /**
     * The author removes a shown tag, and optionally blocks it. The last author tag stays
     * (`invalid_tags`): a deck keeps 1 to 5 of its author's.
     */
    async remove(
      customerId: RecordId,
      deckId: string,
      slug: string,
      options: { block: boolean },
    ): Promise<void> {
      const deck = await ownDeck(customerId, deckId)
      const tag = await known(slug)
      const shown = await store.shownTags(deck.id)
      const one = shown.find((candidate) => candidate.tag.id === tag.id)
      if (one?.source === 'author' && authorCount(shown) <= MIN_AUTHOR_TAGS)
        throw new DecksError('invalid_tags')
      await store.removeShown(deck.id, tag.id)
      if (options.block) await store.block(deck.id, tag.id)
      await refresh([deck.id])
    },

    /**
     * Moderation: removes a tag from any deck (even an author's last one). The deck is refreshed
     * even when the row was already gone (the administration deletes it first, see DeckTags).
     */
    async removeFromDeck(moderator: boolean, deck: RecordId, slug: string): Promise<void> {
      moderated(moderator)
      const tag = await own(slug)
      await store.removeShown(deck, tag.id)
      await refresh([deck])
    },

    /**
     * Moderation: `from` becomes a synonym of `into` everywhere. The decision is recorded at once
     * (new uses of `from` land on `into`, pages show `into`); its decks move in the background.
     */
    async merge(moderator: boolean, from: string, into: string): Promise<void> {
      moderated(moderator)
      const source = await own(from)
      const target = await own(into)
      if (source.id === target.id || target.bannedAt || target.mergedInto !== null)
        throw new DecksError('invalid_tags')
      await store.recordMerge(source.id, target.id)
      await deps.queueRewrite(source.id)
    },

    /**
     * Moderation: nobody can add or propose the word again, and it leaves every deck (in the
     * background). Acts on the slug's own row: banning a merged alias leaves its target alone.
     */
    async ban(moderator: boolean, slug: string): Promise<void> {
      moderated(moderator)
      const tag = await own(slug)
      await store.recordBan(tag.id)
      await deps.queueRewrite(tag.id)
    },

    /**
     * The background part of a merge or a ban: up to `limit` decks rewritten, their waiting tags
     * promoted and their catalogue rows refreshed. Returns how many decks changed (0: done).
     */
    async rewriteBatch(tag: RecordId, limit: number): Promise<number> {
      const changed = await store.rewriteBatch(tag, limit)
      await refresh(changed)
      return changed.length
    },

    /** Existing tags starting like what is typed (the tag input's suggestions). */
    async suggest(prefix: string, limit = 8): Promise<Tag[]> {
      const typed = foldSearch(typeof prefix === 'string' ? prefix : '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+/, '')
      return typed ? store.autocomplete(typed, Math.min(Math.max(limit, 1), 20)) : []
    },
  }
}
