import assert from 'node:assert/strict'
import { sql } from '@payloadcms/db-postgres'
import { getPayload } from 'payload'
import config from '../src/payload.config'

// The catalogue read model on the real database: its three tables, the trigram extension and every
// index the catalogue queries rely on, each sort ending with `deck` as tie-break.
if (!new URL(process.env['DATABASE_URL'] || '').pathname.endsWith('_test'))
  throw new Error('Base isolée _test requise')
const payload = await getPayload({ config })
const rows = async (query: ReturnType<typeof sql>) =>
  ((await payload.db.drizzle.execute(query)) as { rows: Record<string, string>[] }).rows
try {
  const tables = (
    await rows(sql`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`)
  ).map((row) => row['table_name'])
  for (const table of ['catalogue_entries', 'tag_counts', 'catalogue_meta'])
    assert.ok(tables.includes(table), table)

  const extensions = (await rows(sql`SELECT extname FROM pg_extension`)).map(
    (row) => row['extname'],
  )
  assert.ok(extensions.includes('pg_trgm'), 'pg_trgm')

  const indexes = await rows(sql`
    SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'catalogue_entries'`)
  const definitions = new Map(indexes.map((row) => [row['indexname'], row['indexdef'] ?? '']))
  const expected: Record<string, RegExp> = {
    catalogue_entries_tags_idx: /USING gin \(tags\)/,
    catalogue_entries_languages_idx: /USING gin \(languages\)/,
    catalogue_entries_search_idx: /USING gin \(search\)/,
    catalogue_entries_search_text_trgm_idx: /USING gin \(search_text gin_trgm_ops\)/,
    catalogue_entries_license_idx: /USING btree \(license\)/,
    catalogue_entries_score_idx: /\(score DESC, deck DESC\)/,
    catalogue_entries_followers_idx: /\(followers DESC, deck DESC\)/,
    catalogue_entries_rating_bayes_idx: /\(rating_bayes DESC, deck DESC\)/,
    catalogue_entries_created_at_idx: /\(created_at DESC, deck DESC\)/,
    catalogue_entries_updated_at_idx: /\(updated_at DESC, deck DESC\)/,
    catalogue_entries_name_key_idx: /\(name_key, deck\)/,
    catalogue_entries_size_idx: /\(size, deck\)/,
  }
  for (const [name, pattern] of Object.entries(expected)) {
    assert.ok(definitions.has(name), name)
    assert.match(definitions.get(name) ?? '', pattern, name)
  }

  const [collation] = await rows(sql`
    SELECT collation_name FROM information_schema.columns
    WHERE table_name = 'catalogue_entries' AND column_name = 'name_key'`)
  assert.equal(collation?.['collation_name'], 'und-x-icu')
  console.log('decks.catalogue-schema.integration: ok')
} finally {
  await payload.destroy()
}
process.exit(0)
