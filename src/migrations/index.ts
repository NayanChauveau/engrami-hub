import * as migration_20261119_130809_initial from './20261119_130809_initial'
import * as migration_20261125_103611_delivery_countries from './20261125_103611_delivery_countries'
import * as migration_20261125_150000_accounts_auth_schema from './20261125_150000_accounts_auth_schema'
import * as migration_20261125_151000_accounts_customers from './20261125_151000_accounts_customers'
import * as migration_20261125_152000_accounts_orphan_sweep from './20261125_152000_accounts_orphan_sweep'
import * as migration_20261125_221655_retrait_orders_payments_stripe_addresses_customer_uploads from './20261125_221655_retrait_orders_payments_stripe_addresses_customer_uploads'
import * as migration_20261125_224245_decks from './20261125_224245_decks'
import * as migration_20261126_005922_versions_preview from './20261126_005922_versions_preview'
import * as migration_20261127_115552_anki_devices from './20261127_115552_anki_devices'
import * as migration_20261130_092652_follows from './20261130_092652_follows'
import * as migration_20261130_200000_legal_texts from './20261130_200000_legal_texts'
import * as migration_20261130_220000_legal_texts_empty_pages from './20261130_220000_legal_texts_empty_pages'
import * as migration_20261203_185432_accounts_review_account from './20261203_185432_accounts_review_account'
import * as migration_20261208_120100_accounts_customer_email_index from './20261208_120100_accounts_customer_email_index'
import * as migration_20261224_110446_ratings from './20261224_110446_ratings'
import * as migration_20261224_235900_legal_texts_ratings from './20261224_235900_legal_texts_ratings'
import * as migration_20261225_092406_kit_7f9c6e6 from './20261225_092406_kit_7f9c6e6'
import * as migration_20261226_000000_legal_texts_kept_decks from './20261226_000000_legal_texts_kept_decks'
import * as migration_20261227_000000_deck_stats from './20261227_000000_deck_stats'
import * as migration_20261227_000100_legal_texts_deck_stats from './20261227_000100_legal_texts_deck_stats'
import * as migration_20261228_000000_legal_texts_google from './20261228_000000_legal_texts_google'
import * as migration_20261228_000000_tags from './20261228_000000_tags'
import * as migration_20261228_000100_catalogue_read_model from './20261228_000100_catalogue_read_model'
import * as migration_20261228_000150_catalogue_tasks from './20261228_000150_catalogue_tasks'
import * as migration_20261228_000200_catalogue_backfill from './20261228_000200_catalogue_backfill'
import * as migration_20261228_000300_legal_texts_tags from './20261228_000300_legal_texts_tags'
import * as migration_20261228_000400_catalogue_rebuild from './20261228_000400_catalogue_rebuild'
import * as migration_20261228_000500_legal_texts_analytics from './20261228_000500_legal_texts_analytics'
import * as migration_20261228_000600_verrous_inutiles from './20261228_000600_verrous_inutiles'
import * as migration_20261229_000000_media_holdings from './20261229_000000_media_holdings'
import * as migration_20261229_000100_tag_proposals_settled from './20261229_000100_tag_proposals_settled'
import * as migration_20261230_000000_deck_reports from './20261230_000000_deck_reports'
import * as migration_20261230_000100_legal_texts_reports from './20261230_000100_legal_texts_reports'
import * as migration_20261230_000200_versions_content_sha256 from './20261230_000200_versions_content_sha256'
import * as migration_20261230_000300_legal_texts_error_tracking from './20261230_000300_legal_texts_error_tracking'
import * as migration_20261231_000000_note_search from './20261231_000000_note_search'
import * as migration_20261231_000100_note_search_backfill from './20261231_000100_note_search_backfill'
import * as migration_20261231_000200_github_links from './20261231_000200_github_links'
import * as migration_20261231_000300_card_suggestions from './20261231_000300_card_suggestions'
import * as migration_20261231_000400_legal_texts_suggestions from './20261231_000400_legal_texts_suggestions'
import * as migration_20261231_000500_trusted_publishing from './20261231_000500_trusted_publishing'
import * as migration_20261230_210000_accounts_devices from './20261230_210000_accounts_devices'
import * as migration_20270101_090000_accounts_passkeys from './20270101_090000_accounts_passkeys'

export const migrations = [
  {
    up: migration_20261119_130809_initial.up,
    down: migration_20261119_130809_initial.down,
    name: '20261119_130809_initial',
  },
  {
    up: migration_20261125_103611_delivery_countries.up,
    down: migration_20261125_103611_delivery_countries.down,
    name: '20261125_103611_delivery_countries',
  },
  {
    up: migration_20261125_150000_accounts_auth_schema.up,
    down: migration_20261125_150000_accounts_auth_schema.down,
    name: '20261125_150000_accounts_auth_schema',
  },
  {
    up: migration_20261125_151000_accounts_customers.up,
    down: migration_20261125_151000_accounts_customers.down,
    name: '20261125_151000_accounts_customers',
  },
  {
    up: migration_20261125_152000_accounts_orphan_sweep.up,
    down: migration_20261125_152000_accounts_orphan_sweep.down,
    name: '20261125_152000_accounts_orphan_sweep',
  },
  {
    up: migration_20261125_221655_retrait_orders_payments_stripe_addresses_customer_uploads.up,
    down: migration_20261125_221655_retrait_orders_payments_stripe_addresses_customer_uploads.down,
    name: '20261125_221655_retrait_orders_payments_stripe_addresses_customer_uploads',
  },
  {
    up: migration_20261125_224245_decks.up,
    down: migration_20261125_224245_decks.down,
    name: '20261125_224245_decks',
  },
  {
    up: migration_20261126_005922_versions_preview.up,
    down: migration_20261126_005922_versions_preview.down,
    name: '20261126_005922_versions_preview',
  },
  {
    up: migration_20261127_115552_anki_devices.up,
    down: migration_20261127_115552_anki_devices.down,
    name: '20261127_115552_anki_devices',
  },
  {
    up: migration_20261130_092652_follows.up,
    down: migration_20261130_092652_follows.down,
    name: '20261130_092652_follows',
  },
  {
    up: migration_20261130_200000_legal_texts.up,
    down: migration_20261130_200000_legal_texts.down,
    name: '20261130_200000_legal_texts',
  },
  {
    up: migration_20261130_220000_legal_texts_empty_pages.up,
    down: migration_20261130_220000_legal_texts_empty_pages.down,
    name: '20261130_220000_legal_texts_empty_pages',
  },
  {
    up: migration_20261203_185432_accounts_review_account.up,
    down: migration_20261203_185432_accounts_review_account.down,
    name: '20261203_185432_accounts_review_account',
  },
  {
    up: migration_20261208_120100_accounts_customer_email_index.up,
    down: migration_20261208_120100_accounts_customer_email_index.down,
    name: '20261208_120100_accounts_customer_email_index',
  },
  {
    up: migration_20261224_110446_ratings.up,
    down: migration_20261224_110446_ratings.down,
    name: '20261224_110446_ratings',
  },
  {
    up: migration_20261224_235900_legal_texts_ratings.up,
    down: migration_20261224_235900_legal_texts_ratings.down,
    name: '20261224_235900_legal_texts_ratings',
  },
  {
    up: migration_20261225_092406_kit_7f9c6e6.up,
    down: migration_20261225_092406_kit_7f9c6e6.down,
    name: '20261225_092406_kit_7f9c6e6',
  },
  {
    up: migration_20261226_000000_legal_texts_kept_decks.up,
    down: migration_20261226_000000_legal_texts_kept_decks.down,
    name: '20261226_000000_legal_texts_kept_decks',
  },
  {
    up: migration_20261227_000000_deck_stats.up,
    down: migration_20261227_000000_deck_stats.down,
    name: '20261227_000000_deck_stats',
  },
  {
    up: migration_20261227_000100_legal_texts_deck_stats.up,
    down: migration_20261227_000100_legal_texts_deck_stats.down,
    name: '20261227_000100_legal_texts_deck_stats',
  },
  {
    up: migration_20261228_000000_legal_texts_google.up,
    down: migration_20261228_000000_legal_texts_google.down,
    name: '20261228_000000_legal_texts_google',
  },
  {
    up: migration_20261228_000000_tags.up,
    down: migration_20261228_000000_tags.down,
    name: '20261228_000000_tags',
  },
  {
    up: migration_20261228_000100_catalogue_read_model.up,
    down: migration_20261228_000100_catalogue_read_model.down,
    name: '20261228_000100_catalogue_read_model',
  },
  {
    up: migration_20261228_000150_catalogue_tasks.up,
    down: migration_20261228_000150_catalogue_tasks.down,
    name: '20261228_000150_catalogue_tasks',
  },
  {
    up: migration_20261228_000200_catalogue_backfill.up,
    down: migration_20261228_000200_catalogue_backfill.down,
    name: '20261228_000200_catalogue_backfill',
  },
  {
    up: migration_20261228_000300_legal_texts_tags.up,
    down: migration_20261228_000300_legal_texts_tags.down,
    name: '20261228_000300_legal_texts_tags',
  },
  {
    up: migration_20261228_000400_catalogue_rebuild.up,
    down: migration_20261228_000400_catalogue_rebuild.down,
    name: '20261228_000400_catalogue_rebuild',
  },
  {
    up: migration_20261228_000500_legal_texts_analytics.up,
    down: migration_20261228_000500_legal_texts_analytics.down,
    name: '20261228_000500_legal_texts_analytics',
  },
  {
    up: migration_20261228_000600_verrous_inutiles.up,
    down: migration_20261228_000600_verrous_inutiles.down,
    name: '20261228_000600_verrous_inutiles',
  },
  {
    up: migration_20261229_000000_media_holdings.up,
    down: migration_20261229_000000_media_holdings.down,
    name: '20261229_000000_media_holdings',
  },
  {
    up: migration_20261229_000100_tag_proposals_settled.up,
    down: migration_20261229_000100_tag_proposals_settled.down,
    name: '20261229_000100_tag_proposals_settled',
  },
  {
    up: migration_20261230_000000_deck_reports.up,
    down: migration_20261230_000000_deck_reports.down,
    name: '20261230_000000_deck_reports',
  },
  {
    up: migration_20261230_000100_legal_texts_reports.up,
    down: migration_20261230_000100_legal_texts_reports.down,
    name: '20261230_000100_legal_texts_reports',
  },
  {
    up: migration_20261230_000200_versions_content_sha256.up,
    down: migration_20261230_000200_versions_content_sha256.down,
    name: '20261230_000200_versions_content_sha256',
  },
  {
    up: migration_20261230_000300_legal_texts_error_tracking.up,
    down: migration_20261230_000300_legal_texts_error_tracking.down,
    name: '20261230_000300_legal_texts_error_tracking',
  },
  {
    up: migration_20261231_000000_note_search.up,
    down: migration_20261231_000000_note_search.down,
    name: '20261231_000000_note_search',
  },
  {
    up: migration_20261231_000100_note_search_backfill.up,
    down: migration_20261231_000100_note_search_backfill.down,
    name: '20261231_000100_note_search_backfill',
  },
  {
    up: migration_20261231_000200_github_links.up,
    down: migration_20261231_000200_github_links.down,
    name: '20261231_000200_github_links',
  },
  {
    up: migration_20261231_000300_card_suggestions.up,
    down: migration_20261231_000300_card_suggestions.down,
    name: '20261231_000300_card_suggestions',
  },
  {
    up: migration_20261231_000400_legal_texts_suggestions.up,
    down: migration_20261231_000400_legal_texts_suggestions.down,
    name: '20261231_000400_legal_texts_suggestions',
  },
  {
    up: migration_20261231_000500_trusted_publishing.up,
    down: migration_20261231_000500_trusted_publishing.down,
    name: '20261231_000500_trusted_publishing',
  },
  {
    up: migration_20261230_210000_accounts_devices.up,
    down: migration_20261230_210000_accounts_devices.down,
    name: '20261230_210000_accounts_devices',
  },
  {
    up: migration_20270101_090000_accounts_passkeys.up,
    down: migration_20270101_090000_accounts_passkeys.down,
    name: '20270101_090000_accounts_passkeys',
  },
]
