// The latest migration snapshot follows the schema (P0 `migrations-cliche-a-jour`, 15 December
// 2026): `pnpm db:migrate:create` diffs the site's Payload schema against the newest
// src/migrations/*.json. Twice in one day a merge left that snapshot behind (two branches each
// adding a migration): the next migration would have recreated the other branch's tables. This
// check runs that same diff, without a database, as a step of the static group (tests/run.mjs), not
// among the unit tests: it loads the whole site, which would skew their coverage.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { latestSnapshot, migrationDrift, schemaOfSite } from './support/migrations-cliche'

void test('un cliché en retard est vu : la table qu’il ne connaît pas', async () => {
  const schema = await schemaOfSite()
  const stale = structuredClone(schema.after) as { tables: Record<string, unknown> }
  const [table] = Object.keys(stale.tables)
  assert.ok(table)
  Reflect.deleteProperty(stale.tables, table)
  const drift = await migrationDrift(schema, stale)
  assert.ok(drift.length > 0)
  assert.match(drift.join('\n'), new RegExp(table.replace(/^public\./, '')))
})

void test(
  'le dernier cliché des migrations suit le schéma du site',
  { skip: latestSnapshot() ? false : 'pas de migration' },
  async () => {
    const latest = latestSnapshot()
    assert.ok(latest)
    const drift = await migrationDrift(await schemaOfSite(), latest.snapshot)
    assert.deepEqual(
      drift,
      [],
      `${latest.file} ne suit pas le schéma du site : pnpm db:migrate:create <nom> écrit ce qui manque ; si une fusion l’a laissé en retard (la migration d’une autre branche y manque), remplacer ce cliché par le schéma entier (régénérer la migration après les autres).\n${drift.join('\n')}`,
    )
  },
)
