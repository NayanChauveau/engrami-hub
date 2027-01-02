// Engrami hub: the tests of its own module (decks) in `pnpm test`, hooked into the kit's runner
// (tests/run.mjs) at its fixed points: the contract is at the top of tests/support/site-suite.mjs.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

/**
 * The interpreter of the engrami checker (Python >= 3.13, as in the image): HUB_PYTHON when set,
 * otherwise the first of python3.14, python3.13 and python3 that is recent enough.
 */
function hubPython() {
  const candidates = [process.env['HUB_PYTHON'], 'python3.14', 'python3.13', 'python3'].filter(
    Boolean,
  )
  for (const candidate of candidates) {
    const probe = spawnSync(candidate, [
      '-c',
      'import sys; sys.exit(0 if sys.version_info >= (3, 13) else 1)',
    ])
    if (probe.status === 0) return candidate
  }
  throw new Error(`Python >= 3.13 introuvable (${candidates.join(', ')}) : définir HUB_PYTHON`)
}

/** What a server or script needs to run the checker on the hub's files (`dir`). */
const checker = (dir) => ({
  HUB_DATA_DIR: dir,
  HUB_PYTHON: hubPython(),
  PYTHONPATH: resolve('vendor/engrami'),
})

export async function databaseStages({ stage, payload, database, withoutTotp }) {
  await stage(
    'database',
    'Intégration decks : pseudos, decks, jetons de publication, accès et versions immuables',
    async () => {
      const env = withoutTotp(await database('decks'))
      for (const file of [
        'tests/decks.integration.ts',
        'tests/decks.devices.integration.ts',
        'tests/decks.follows.integration.ts',
        'tests/decks.ratings.integration.ts',
        'tests/decks.stats.integration.ts',
        'tests/decks.tags.integration.ts',
        'tests/decks.catalogue-schema.integration.ts',
        'tests/decks.catalogue-index.integration.ts',
        'tests/decks.backfill.integration.ts',
        'tests/decks.moderation.integration.ts',
        'tests/decks.deck-reports.integration.ts',
        'tests/decks.note-search.integration.ts',
        'tests/decks.github-links.integration.ts',
        'tests/decks.card-suggestions.integration.ts',
        'tests/decks.trusted-publishing.integration.ts',
        'tests/decks.catalogue-repair.integration.ts',
        'tests/decks.catalogue-rebuild-migration.integration.ts',
        'tests/decks.media.integration.ts',
        // Timed benchmark (200,000 rows): it fails whenever the machine is loaded, so it runs only
        // on demand, `ENGRAMI_SCALE_TEST=1 pnpm test --group=database`.
        ...(process.env['ENGRAMI_SCALE_TEST'] === '1'
          ? ['tests/decks.catalogue-scale.integration.ts']
          : []),
      ])
        await payload(['run', file], env)
    },
    ['tests/decks.integration.ts'],
  )
}

export async function webStages({ stage, payload, database, withServer, withoutTotp, directory }) {
  await stage(
    'web',
    'Decks : API de publication, service au plugin et plugin réel (build de production)',
    async () => {
      const env = {
        ...(await database('decks_http')),
        ...checker(join(directory, 'decks-hub')),
        // Small enough to send a larger body quickly; the valid test archives weigh a few KiB.
        HUB_MAX_UPLOAD_BYTES: String(1024 * 1024),
        // Short, so that the stats test sees the counts in the database within seconds.
        DECK_STATS_FLUSH_MS: '300',
      }
      // The site's settings, so that the catalogue script can open the site (maintenance stays on).
      await payload(['run', 'src/scripts/seed.ts'], withoutTotp(env))
      await withServer('start', env, async (env) => {
        await payload(['run', 'tests/decks.http.ts'], withoutTotp(env))
        // Reads back what it publishes, then runs engrami/addon (../engrami) when present.
        const addon = resolve(process.env['ENGRAMI_ADDON_SRC'] || '../engrami/addon/src')
        if (!existsSync(join(addon, 'engrami_addon', 'sources.py')))
          console.log(`  SKIP test réel du plugin : ${addon} absent (dépôt engrami à côté)`)
        await payload(['run', 'tests/decks.serve.http.ts'], withoutTotp(env))
        await payload(['run', 'tests/decks.stats.http.ts'], withoutTotp(env))
        // The catalogue, the deck page and the card preview (turns maintenance off).
        await payload(['run', 'tests/decks.catalogue.http.ts'], withoutTotp(env))
        await payload(['run', 'tests/decks.devices.http.ts'], withoutTotp(env))
        await payload(['run', 'tests/decks.follows.http.ts'], withoutTotp(env))
      })
    },
    [
      'tests/decks.http.ts',
      'tests/decks.serve.http.ts',
      'tests/decks.stats.http.ts',
      'tests/decks.addon.test.py',
      'tests/decks.catalogue.http.ts',
    ],
  )
}

export const browser = {
  // Uploaded decks of the browser journeys; the author journey publishes through the API
  // (tests/e2e/decks-author.spec.ts), which runs the checker.
  // The deck statistics reach the database within a test's wait (tests/e2e/decks-author.spec.ts).
  env: ({ directory }) => ({
    DECK_STATS_FLUSH_MS: '300',
    // The fake GitHub of tests/e2e/suggest-fix.spec.ts: the server holds its issues here
    // (src/modules/decks/adapters/github/fake.ts). The journeys run on the production build (série
    // 62 of the kit), which refuses the fake unless this switch is set and APP_URL is a loopback
    // address; a deployment refuses every *_LOCAL_PRODUCTION value. Not in the web stage.
    ENGRAMI_FAKE_GITHUB_FILE: join(directory, 'fake-github.json'),
    ENGRAMI_FAKE_GITHUB_LOCAL_PRODUCTION: 'true',
    ...(existsSync('tests/e2e/decks-author.spec.ts')
      ? checker(join(directory, 'hub'))
      : { HUB_DATA_DIR: join(directory, 'hub') }),
  }),
  // The published decks of the catalogue journey (tests/e2e/decks-catalogue.spec.ts).
  async setup({ payload, withoutTotp }, env) {
    if (existsSync('tests/e2e/decks-catalogue.setup.ts'))
      await payload(['run', 'tests/e2e/decks-catalogue.setup.ts'], withoutTotp(env))
    // The decks of the « Suggérer une correction » journey (tests/e2e/suggest-fix.spec.ts).
    if (existsSync('tests/e2e/suggest-fix.setup.ts'))
      await payload(['run', 'tests/e2e/suggest-fix.setup.ts'], withoutTotp(env))
  },
}
