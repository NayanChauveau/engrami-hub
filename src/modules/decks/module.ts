import { DeviceAuthorizations } from './adapters/payload/DeviceAuthorizations'
import { DeviceTokens } from './adapters/payload/DeviceTokens'
import { DeckTagBlocks } from './adapters/payload/DeckTagBlocks'
import { DeckTags } from './adapters/payload/DeckTags'
import { Follows } from './adapters/payload/Follows'
import { MediaHoldings } from './adapters/payload/MediaHoldings'
import { RatingReports } from './adapters/payload/RatingReports'
import { DeckReports } from './adapters/payload/DeckReports'
import { CardSuggestions } from './adapters/payload/CardSuggestions'
import { SuggestionBlocks } from './adapters/payload/SuggestionBlocks'
import { DeckGithubLinks } from './adapters/payload/DeckGithubLinks'
import { GithubLinkStates } from './adapters/payload/GithubLinkStates'
import { DeckPublishSessions } from './adapters/payload/DeckPublishSessions'
import { Ratings } from './adapters/payload/Ratings'
import { TagProposals } from './adapters/payload/TagProposals'
import { Tags } from './adapters/payload/Tags'
import type { SiteModule } from '@/core/modules/types'
import { accountsExtension } from './adapters/payload/account-deletion'
import { Authors } from './adapters/payload/Authors'
import { DeckStats } from './adapters/payload/DeckStats'
import { Decks } from './adapters/payload/Decks'
import {
  catalogueMaintenance,
  CARD_SUGGESTIONS_PURGE_TASK,
  collectMediaNow,
  purgeCardSuggestions,
  DECK_REPORTS_PURGE_TASK,
  NOTE_SEARCH_BACKFILL_TASK,
  noteSearchBackfill,
  deckReports,
  MEDIA_GC_TASK,
  rewriteTagDecks,
  statsStore,
  TAG_REWRITE_TASK,
} from './composition'
import { utcDay } from './domain/stats'
import { Editions } from './adapters/payload/Editions'
import { Versions } from './adapters/payload/Versions'

/** Engrami decks: authors' handles, decks and their publish tokens, editions and versions. */
export const decksModule: SiteModule = {
  name: 'decks',
  // `authors.customer` points to the accounts module's `customers` collection.
  dependsOn: ['accounts'],
  collections: [
    Authors,
    Decks,
    Editions,
    Versions,
    DeviceAuthorizations,
    DeviceTokens,
    Follows,
    Ratings,
    RatingReports,
    DeckReports,
    DeckGithubLinks,
    GithubLinkStates,
    DeckPublishSessions,
    CardSuggestions,
    SuggestionBlocks,
    DeckStats,
    Tags,
    DeckTags,
    TagProposals,
    DeckTagBlocks,
    MediaHoldings,
  ],
  // The tags' rows go with their deck (and the proposals with their account): the foreign keys cascade.
  schema: [
    {
      table: 'deck_tags',
      onDelete: [
        { column: 'deck_id', action: 'cascade' },
        { column: 'tag_id', action: 'cascade' },
      ],
    },
    {
      table: 'tag_proposals',
      onDelete: [
        { column: 'deck_id', action: 'cascade' },
        { column: 'tag_id', action: 'cascade' },
        { column: 'customer_id', action: 'cascade' },
      ],
    },
    // A deck's reports go with it.
    { table: 'deck_reports', onDelete: [{ column: 'deck_id', action: 'cascade' }] },
    // A deck's link and linking states go with it; the states with their account too, and a link
    // outlives the account that made it (it belongs to the deck).
    {
      table: 'deck_github_links',
      onDelete: [
        { column: 'deck_id', action: 'cascade' },
        { column: 'linked_by_id', action: 'set null' },
      ],
    },
    {
      table: 'github_link_states',
      onDelete: [
        { column: 'deck_id', action: 'cascade' },
        { column: 'customer_id', action: 'cascade' },
      ],
    },
    // A deck's publish sessions go with it.
    { table: 'deck_publish_sessions', onDelete: [{ column: 'deck_id', action: 'cascade' }] },
    // A deck's suggestions go with it; a deleted account's lose it (and its block rows go).
    {
      table: 'card_suggestions',
      onDelete: [
        { column: 'deck_id', action: 'cascade' },
        { column: 'customer_id', action: 'set null' },
      ],
    },
    { table: 'suggestion_blocks', onDelete: [{ column: 'customer_id', action: 'cascade' }] },
    {
      table: 'deck_tag_blocks',
      onDelete: [
        { column: 'deck_id', action: 'cascade' },
        { column: 'tag_id', action: 'cascade' },
      ],
    },
  ],
  // Account deletion hides the decks; the account page links to the author space (account-deletion.ts).
  extensions: { accounts: accountsExtension },
  // The review panels: pending decks, "Valider" and "Masquer" (admin/PendingDecks.tsx), then the
  // reported decks, "Masquer le deck" and "Ignorer" (admin/ReportedDecks.tsx), then the reported
  // ratings, "Masquer" and "Ignorer" (admin/ReportedRatings.tsx), then the reported suggestions of
  // fixes, "Bloquer" and "Ignorer" (admin/ReportedSuggestions.tsx).
  dashboard: [
    '/modules/decks/admin/PendingDecks#PendingDecks',
    '/modules/decks/admin/ReportedDecks#ReportedDecks',
    '/modules/decks/admin/ReportedRatings#ReportedRatings',
    '/modules/decks/admin/ReportedSuggestions#ReportedSuggestions',
  ],
  // The nightly follows snapshot (utc day, so the deploy's clock does not matter).
  tasks: [
    {
      slug: 'decks-follows-snapshot',
      retries: 2,
      schedule: [{ cron: '30 3 * * *', queue: 'decks' }],
      handler: async ({ req }) => {
        await statsStore(req.payload, req).snapshotFollows(utcDay(new Date()))
        return { output: {} }
      },
    },
    // The hourly repair of the catalogue: the rows of the decks changed since the last run, the
    // rows that drifted, then the time-derived columns (counters, scores). A failure reaches
    // Payload's job retry.
    {
      slug: 'decks-catalogue-refresh',
      retries: 2,
      schedule: [{ cron: '15 * * * *', queue: 'decks' }],
      handler: async ({ req }) => {
        await catalogueMaintenance(req.payload).refreshCounters()
        return { output: {} }
      },
    },
    // Rewrites every row from the collections. Not scheduled: queued by the catalogue migration
    // and by an admin.
    {
      slug: 'decks-catalogue-rebuild',
      retries: 2,
      handler: async ({ req }) => {
        await catalogueMaintenance(req.payload).rebuildAll()
        return { output: {} }
      },
    },
    // A merge or a ban of a tag, applied to its decks in batches (queued by the tags use cases with
    // the decision). Resumable and idempotent: a retry carries on with the decks left.
    {
      slug: TAG_REWRITE_TASK,
      retries: 5,
      inputSchema: [{ name: 'tag', type: 'number', required: true }],
      handler: async ({ input, req }) => {
        const tag = Number(Reflect.get(Object(input), 'tag'))
        if (!Number.isSafeInteger(tag)) throw new Error('decks-tag-rewrite: no tag id')
        return { output: { decks: await rewriteTagDecks(req.payload, tag) } }
      },
    },
    // The daily media collection (spec §5): expired unreferenced holdings, then the blobs nobody
    // holds or names, then the orphan blob files. A failure stops it; the retry starts again.
    {
      slug: MEDIA_GC_TASK,
      retries: 1,
      schedule: [{ cron: '0 4 * * *', queue: 'decks' }],
      handler: async ({ req }) => ({ output: { ...(await collectMediaNow(req.payload)) } }),
    },
    // The deck reports' retention (legal texts, privacy): the reporters' contacts after 180 days
    // at the latest, settled reports a year after they were settled.
    {
      slug: DECK_REPORTS_PURGE_TASK,
      retries: 2,
      schedule: [{ cron: '20 4 * * *', queue: 'decks' }],
      handler: async ({ req }) => ({
        output: { ...(await deckReports(req.payload, req).purge()) },
      }),
    },
    // The suggestions' retention (spec « Limits and abuse »): the account of a suggestion after 90
    // days, the row after a year.
    {
      slug: CARD_SUGGESTIONS_PURGE_TASK,
      retries: 2,
      schedule: [{ cron: '40 4 * * *', queue: 'decks' }],
      handler: async ({ req }) => ({ output: { ...(await purgeCardSuggestions(req.payload)) } }),
    },
    // Fills the note index of the editions that have none (published before it existed): queued by
    // the migration that creates it, and every hour, because the deploy's previous web container can
    // take the migration's job first and, not knowing the task, fails it for good (29 December
    // 2026). Resumable: an edition that has rows is skipped, so a run with nothing left is one query.
    {
      slug: NOTE_SEARCH_BACKFILL_TASK,
      retries: 3,
      schedule: [{ cron: '5 * * * *', queue: 'decks' }],
      handler: async ({ req }) => ({ output: { ...(await noteSearchBackfill(req.payload)) } }),
    },
  ],
  queues: ['decks'],
  // The catalogue's read models (migration 20261228_000100_catalogue_read_model): plain tables
  // rebuilt from the collections, outside Payload's schema, ignored by its schema comparisons.
  readModels: {
    tables: [
      'catalogue_entries',
      'tag_counts',
      'catalogue_meta',
      'decks_note_search',
      'decks_note_search_notetypes',
    ],
    extensions: ['pg_trgm'],
  },
  migrations: [
    '20261231_000500_trusted_publishing',
    '20261231_000300_card_suggestions',
    '20261231_000200_github_links',
    '20261231_000100_note_search_backfill',
    '20261231_000000_note_search',
    '20261230_000000_deck_reports',
    '20261229_000000_media_holdings',
    '20261228_000400_catalogue_rebuild',
    '20261228_000200_catalogue_backfill',
    '20261228_000150_catalogue_tasks',
    '20261228_000100_catalogue_read_model',
    '20261228_000000_tags',
    '20261227_000000_deck_stats',
    '20261224_110446_ratings',
    '20261130_092652_follows',
    '20261127_115552_anki_devices',
    '20261125_224245_decks',
    '20261126_005922_versions_preview',
  ],
  // The hub's homepage shows the recent decks (ui/RecentDecks.tsx): it belongs to this module, like
  // the catalogue's route (a file that imports a module is listed by it; tests/architecture.test.ts).
  routes: [
    'src/app/(frontend)/[locale]/anki/autoriser/page.tsx',
    'src/app/(frontend)/[locale]/compte/appareils/page.tsx',
    'src/app/(frontend)/[locale]/compte/suivis/page.tsx',

    // The Engrami GitHub App's return to the hub (a deck linked to its repository).
    'src/app/(frontend)/api/decks/github/callback/route.ts',

    'src/app/(frontend)/api/anki/device/route.ts',
    'src/app/(frontend)/api/anki/token/route.ts',
    'src/app/(frontend)/api/anki/me/route.ts',
    'src/app/(frontend)/api/anki/revoke/route.ts',
    'src/app/(frontend)/api/anki/follows/route.ts',

    'src/app/(frontend)/[locale]/page.tsx',
    'src/app/(frontend)/api/envois/publish/[edition]/route.ts',
    'src/app/(frontend)/api/envois/publish-media/route.ts',
    'src/app/(frontend)/api/publish-missing/route.ts',
    'src/app/(frontend)/api/publish-token/route.ts',
    'src/app/(frontend)/d/[[...path]]/route.ts',
    'src/app/(frontend)/[locale]/compte/decks/page.tsx',
    'src/app/(frontend)/[locale]/compte/decks/[deckId]/page.tsx',
    'src/app/(frontend)/[locale]/decks/page.tsx',
    'src/app/(frontend)/[locale]/decks/tag/[slug]/page.tsx',
    'src/app/(frontend)/api/tags/suggest/route.ts',
    'src/app/(frontend)/decks-sitemap.xml/route.ts',
    'src/app/(frontend)/decks-sitemap/[page]/route.ts',
    'src/app/(frontend)/badge/[handle]/[deck]/route.ts',
    'src/app/(frontend)/[locale]/d/[handle]/[deck]/page.tsx',
    'src/app/(frontend)/[locale]/d/[handle]/[deck]/not-found.tsx',
    'src/app/(frontend)/[locale]/d/[handle]/[deck]/corriger/page.tsx',
    'src/app/(frontend)/[locale]/suggestions/signaler/[id]/page.tsx',
    'src/app/(frontend)/preview/[handle]/[deck]/[edition]/[note]/[side]/route.ts',
    'src/app/(frontend)/preview/[handle]/[deck]/[edition]/note/[guid]/[side]/route.ts',
  ],
  files: [
    'tests/support/seed-catalogue.ts',
    // The catalogue rebuilt at deploy by migration 20261228_000400, without the autorun crons.
    'tests/decks.catalogue-rebuild-migration.integration.ts',
    'tests/decks.catalogue-fence.test.ts',
    'tests/decks.backfill.test.ts',
    'tests/decks.catalogue-tasks.test.ts',
    'tests/decks.ratings.config.test.ts',
    'tests/decks.tags.config.test.ts',
    'tests/decks.tags.test.ts',
    'tests/decks.forms.test.ts',
    'tests/decks.media.test.ts',
    'tests/decks.media-routes.config.test.ts',
    'tests/decks.media.integration.ts',
    'tests/decks.tags-usecases.test.ts',
    'tests/decks.tags-routes.test.ts',
    'tests/decks.tags.ui.test.tsx',
    'tests/decks.tags.integration.ts',
    'tests/decks.catalogue-index.integration.ts',
    'tests/decks.backfill.integration.ts',
    'tests/decks.moderation.integration.ts',
    'tests/decks.catalogue-repair.integration.ts',
    'tests/decks.catalogue-scale.integration.ts',
    'tests/decks.sitemap.test.ts',
    'tests/decks.badge.test.ts',
    'tests/support/in-memory-tags.ts',
    'tests/decks.ranking.test.ts',
    'tests/decks.ratings.test.ts',
    'tests/decks.deck-reports.test.ts',
    'tests/decks.visible-text.test.ts',
    'tests/decks.card-suggestion.test.ts',
    'tests/decks.github.test.ts',
    'tests/decks.github-links.test.ts',
    'tests/decks.github-routes.test.ts',
    'tests/decks.card-suggestions-endpoints.test.ts',
    'tests/decks.suggestion-collections.test.ts',
    'tests/decks.suggestion-adapters.test.ts',
    'tests/decks.suggestion-stores.test.ts',
    'tests/decks.follows-store.test.ts',
    'tests/support/fake-drizzle.ts',
    'tests/decks.github-links.integration.ts',
    'tests/decks.card-suggestions.test.ts',
    'tests/decks.card-suggestions.integration.ts',
    'tests/decks.github-links.ui.test.tsx',
    'tests/support/in-memory-github-links.ts',
    'tests/decks.trusted-publishing.integration.ts',
    'tests/decks.note-index.test.ts',
    'tests/decks.note-search.integration.ts',
    'tests/decks.deck-reports.integration.ts',
    'tests/decks.deck-reports.ui.test.tsx',
    'tests/decks.suggest-fix.ui.test.tsx',
    'tests/decks.suggestion-reports.ui.test.tsx',
    'tests/decks.suggest-fix.test.ts',
    'tests/decks.stats.test.ts',
    'tests/decks.ratings.integration.ts',
    'tests/decks.stats.integration.ts',
    'tests/decks.ratings.ui.test.tsx',
    'tests/decks.stats.ui.test.tsx',
    'tests/decks.stats-fallback.test.ts',
    'tests/support/payload-api.ts',
    'tests/decks.follows.test.ts',
    'tests/decks.follows.integration.ts',
    'tests/decks.follows.http.ts',
    'tests/decks.follows.ui.test.tsx',
    'tests/decks.journey.ui.test.tsx',
    'tests/e2e/follows.spec.ts',
    'tests/e2e/ratings.spec.ts',
    'tests/decks.devices.ui.test.tsx',
    'tests/e2e/anki-connect.spec.ts',

    'tests/decks.devices.http.ts',
    'tests/decks.devices.test.ts',
    'tests/decks.devices.integration.ts',
    'tests/decks.addon.test.py',
    'tests/decks.components.ui.test.tsx',
    'tests/decks.domain.test.ts',
    'tests/decks.trusted-publishing-domain.test.ts',
    'tests/decks.oidc-verifier.test.ts',
    'tests/decks.trusted-publishing.test.ts',
    'tests/decks.publish-token-route.test.ts',
    'tests/support/in-memory-publish-sessions.ts',
    'tests/decks.files.test.ts',
    'tests/decks.deck-json-memory.check.ts',
    'tests/decks.http.ts',
    'tests/decks.catalogue.http.ts',
    'tests/decks.catalogue.test.ts',
    'tests/decks.card-preview-console.test.ts',
    'tests/support/card-preview-console.ts',
    'tests/decks.legal-suggestions.test.ts',
    'tests/decks.catalogue.ui.test.tsx',
    'tests/decks.integration.ts',
    'tests/decks.page.ui.test.tsx',
    'tests/decks.preview.test.ts',
    'tests/decks.publish.test.ts',
    'tests/decks.review.test.ts',
    'tests/decks.session.test.ts',
    'tests/decks.copy.test.ts',
    'tests/decks.version-label.test.ts',
    'tests/decks.ui.test.tsx',
    'tests/decks.serve.http.ts',
    'tests/decks.stats.http.ts',
    'tests/decks.serve.test.ts',
    'tests/decks.workspace.test.ts',
    'tests/e2e/decks-author.spec.ts',
    'tests/e2e/decks-catalogue.setup.ts',
    'tests/e2e/decks-catalogue.spec.ts',
    'tests/e2e/suggest-fix.setup.ts',
    'tests/e2e/suggest-fix.spec.ts',
    'tests/support/suggest-fix-seed.ts',
    'tests/support/catalogue-seed.ts',
    'tests/support/deck-archive.ts',
    'tests/support/in-memory-decks.ts',
  ],
}
