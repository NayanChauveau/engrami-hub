// The site's own part of `pnpm test`: tests/site-suite.mjs, per site (starter.json), optional.
// tests/run.mjs runs the starter's stages and calls the site's hooks at fixed points, so a site
// adds the tests of its own modules without changing the runner. Every export is optional:
//
//   export async function staticStages(suite)    after the starter's static stages
//   export async function databaseStages(suite)  after the starter's database stages
//   export async function webStages(suite)       after the starter's web stages, before the browser
//   export const browser = {
//     env(suite) { return {} },                  extra variables of the browser stage (next dev)
//     async setup(suite, env) {},                after the seed, before the server starts
//     timeout: 600000,                           of the Playwright run, in milliseconds
//     async stages(suite, part) {},              the site's own browser stages, in each part of
//                                                the browser group; `part.files` are its journeys
//                                                (tests/support/browser-parts.mjs): a stage tied to
//                                                a journey runs where that journey is, so that its
//                                                time counts in the balance of the parts
//     stageJourneys: ['x.spec.ts'],              the journeys such a stage runs: their weight in
//   }                                            tests/e2e/durees.json is the stage's, written by
//                                                hand, never replaced by `pnpm test --durees`
//
// `suite` holds the runner's tools: `stage(group, name, action, requires?)`, `run(command, args,
// env?, timeout?)`, `payload(args, env?)` (a Payload script), `database(name)` (a fresh database
// migrated like the others, created on first use; resolves to its environment), `withoutTotp(env)`,
// `withServer(mode, env, action)`, `openSite(name, env, action)` (a seeded site open to visitors on
// the production build, with the visitor mailbox of the accounts module), `directory` (temporary
// folder of the run) and `build`.

/**
 * @typedef {(suite: Record<string, unknown>) => Promise<void>} StageHook
 * @typedef {{ index: number, total: number, files: string[] }} BrowserPart
 * @typedef {{
 *   staticStages: StageHook,
 *   databaseStages: StageHook,
 *   webStages: StageHook,
 *   browser: {
 *     env: (suite: Record<string, unknown>) => Record<string, string>,
 *     setup: (suite: Record<string, unknown>, env: Record<string, string>) => Promise<void>,
 *     timeout: number,
 *     stages: (suite: Record<string, unknown>, part: BrowserPart) => Promise<void>,
 *     stageJourneys: string[],
 *   },
 * }} SiteSuite
 */

const hooks = ['staticStages', 'databaseStages', 'webStages', 'browser']
const browserKeys = ['env', 'setup', 'timeout', 'stages', 'stageJourneys']

/**
 * The hooks of a site's suite module, checked: an unknown or misspelt export would be silently
 * skipped, and a site would believe its tests ran.
 * @param {Record<string, any>} module
 * @returns {SiteSuite}
 */
export function siteSuiteHooks(module) {
  const problems = []
  for (const name of Object.keys(module))
    if (!hooks.includes(name))
      problems.push(`export inconnu « ${name} » (attendus : ${hooks.join(', ')})`)
  for (const name of hooks.slice(0, 3))
    if (name in module && typeof module[name] !== 'function')
      problems.push(`${name} doit être une fonction`)
  const browser = module['browser']
  if (browser !== undefined) {
    if (typeof browser !== 'object' || browser === null) problems.push('browser doit être un objet')
    else {
      for (const key of Object.keys(browser))
        if (!browserKeys.includes(key))
          problems.push(`browser.${key} inconnu (attendus : ${browserKeys.join(', ')})`)
      for (const key of ['env', 'setup', 'stages'])
        if (key in browser && typeof browser[key] !== 'function')
          problems.push(`browser.${key} doit être une fonction`)
      if (
        'stageJourneys' in browser &&
        !(
          Array.isArray(browser.stageJourneys) &&
          browser.stageJourneys.every((file) => typeof file === 'string')
        )
      )
        problems.push('browser.stageJourneys doit être une liste de fichiers de parcours')
      if ('timeout' in browser && !(Number.isInteger(browser.timeout) && browser.timeout > 0))
        problems.push('browser.timeout doit être un nombre entier de millisecondes')
    }
  }
  if (problems.length) throw new Error(`tests/site-suite.mjs : ${problems.join(' ; ')}.`)
  const none = () => Promise.resolve()
  return {
    staticStages: module['staticStages'] ?? none,
    databaseStages: module['databaseStages'] ?? none,
    webStages: module['webStages'] ?? none,
    browser: {
      env: browser?.env ?? (() => ({})),
      setup: browser?.setup ?? none,
      // A cold CI runner compiles each page on first visit (next dev): a site with more journeys
      // passed 5 minutes on its first push. The job itself stops at 20 (ci.yml).
      timeout: browser?.timeout ?? 600000,
      stages: browser?.stages ?? none,
      stageJourneys: browser?.stageJourneys ?? [],
    },
  }
}
