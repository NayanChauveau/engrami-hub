#!/usr/bin/env node
/**
 * The engine (tâche T; 153, 11 December 2026: ci-changes.mjs, tested-commits.mjs and rodage.mjs
 * in one file): for a change, which checks to run, which already passed on the same code, and
 * which journeys still have to prove themselves. Three readings of one question, « qu'est-ce que
 * ce changement demande ? », over the machine's one place of results (scripts/instables.mjs).
 *
 *   node scripts/moteur.mjs ci <base-sha>        ci.yml, job `changes`: the groups and jobs a push needs
 *   node scripts/moteur.mjs ci --tested          this tree already passed every check
 *   node scripts/moteur.mjs rodage [--base=<ref>] [--app]   the journeys changed and not yet broken in
 *
 * tests/run.mjs reads it for its targeted run and the commits it records; scripts/release.mjs for
 * what it pushes. Its three parts follow, each with its own notes.
 *
 * — 1. What a push needs (was scripts/ci-changes.mjs) —
 *
 * Which CI checks a push needs, from the files it changes (GitHub Actions minutes are counted on
 * private repositories). The static, database and web groups run, as does the container job,
 * whenever the site may change. The browser tests run only when what a visitor gets may change; the
 * module removal trials of the starter only when a module, a page, a test or a script does. A push
 * that only touches the app a site added (`mobile/`), or a shared package the site does not depend
 * on (`packages/*`), runs the static group alone, which checks them (scripts/workspace-checks.mjs),
 * and does not rebuild nor redeploy the site (`site=false`). A push that only touches what the static
 * group alone reads (the documentation, the CI's own files, the agents' skills) runs it alone too,
 * but the site is still built: a release pull request publishes the images of its tree.
 * Anything unknown (manual run, first push of a branch, rewritten history) runs every one of these
 * groups. The Lighthouse budget (`performance`) never runs on a push or a pull request:
 * performance.yml runs it once a week, on the release pull request, or by hand.
 *
 * The browser group, the longest, runs as BROWSER_SHARDS parallel jobs (`pnpm test --group=browser
 * --shard=1/3`): `jobs` lists them, one CI job each.
 *
 * CLI (ci.yml, job `changes`): `node scripts/ci-changes.mjs <base-sha>` prints `groups=<json>`,
 * `jobs=<json>`, `modules=<true|false>` and `site=<true|false>` for $GITHUB_OUTPUT; no base, or one
 * git cannot diff: everything. `--tested`: this exact tree already passed every check (a release
 * pull request, merged as is): no test job, the images are still built and deployed.
 * The base of a push is the last commit whose run passed every check, not the previous push: the
 * code of a failed run is checked again in full by the next one.
 *
 * — 2. The commits already tested (was scripts/tested-commits.mjs) —
 *
 * The commits on which the full suite (`pnpm test`, every group, no shard) passed here, with a
 * clean tree from start to end. `pnpm release --pousser` only pushes one of them, or one that
 * differs from it by the day's `pnpm audits` report only (an owner's rule of 3 December 2026: a
 * release leaves only what passed in full on this machine; 10 December 2026: the full suite,
 * nothing skipped, never a targeted or inherited one).
 *
 * For `pnpm test`, a targeted run counts (first release, 8 December 2026: five full runs of 25
 * minutes, one for a single line of the CI). A commit that differs from a fully tested one by TARGET_MAX_FILES
 * files at most replays only the groups those files touch, chosen as in CI
 * (scripts/ci-changes.mjs, `targetedGroups`): `pnpm test` does it by itself, `pnpm test --complet`
 * runs everything. Its record names the fully tested commit it starts from and the groups it ran.
 * Beyond TARGET_MAX_FILES, the full suite runs.
 *
 * A setting of the site, in audits.site.json (without it, nothing is recorded nor required):
 *   { "release": { "exigerSuite": true } }
 *
 * Kept in the machine's one place of results (scripts/instables.mjs, `kind: 'suite'` lines of
 * historique-tests.jsonl, beside the test lock; TEST_SUITE_LOCK_DIR to move it; it replaces
 * tested-<dépôt>.json since 9 December 2026), each line with its repository (`depot`): every
 * worktree of a repository shares them, as a commit is the same everywhere.
 * Standard library only.
 *
 * — 3. The rodage of the journeys (was scripts/rodage.mjs) —
 *
 * Règle de rodage (porteur, 4 December 2026, 2 passages since 6 December 2026: « c'est beaucoup de
 * temps de perdu pour des cas très rares »): a new or changed journey (tests/e2e/*.spec.ts) passes
 * 2 times in a row under GitHub's conditions before it goes into a batch, 5 times if it was seen
 * flaky (the detector's history, or a line of tests/INSTABLES.md still to fix: scripts/instables.mjs):
 *
 *   pnpm test --comme-ci --group=browser --fois=2 tests/e2e/<parcours>.spec.ts
 *
 * That command notes the journey's content here; `node scripts/moteur.mjs rodage` lists the journeys added
 * or changed since main (committed or not) that have not passed so, as they are now, and fails if
 * there are any. The 00 runs it on each branch before a batch (skill tests-et-boucle-rapide).
 *
 * The app's journeys (mobile/e2e/*.yaml, Maestro) follow the same rule on each platform (porteur,
 * 8 December 2026: « chaque parcours doit passer deux fois de suite », sur iOS et sur Android): each
 * `pnpm test:e2e-app` run notes, for each journey it played, its passes in a row on that platform
 * (a failure starts again from zero), keyed by the journey and the shared subflows it may call
 * (mobile/e2e/commun/): a changed subflow asks every journey again. `--fois 2` plays them twice.
 * The app's rodage blocks neither a pre-lot nor a lot (porteur, 9 December 2026, tâche T: « le
 * pré-lot ne l'exige plus ») : `moteur.mjs rodage` says what is missing and the one command that does
 * it (`--platform les-deux`: iOS, then Android if iOS is green); `--app` requires it (the
 * night's big run, the release).
 *
 * The record is the machine's one place of results (scripts/instables.mjs, `kind: 'rodage'` lines
 * of historique-tests.jsonl, beside the test lock; TEST_SUITE_LOCK_DIR to move it; it replaces
 * rodage.json since 9 December 2026), keyed by the file's content: two worktrees of one
 * repository agree. Standard library only.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  appendEntries,
  detectFlaky,
  flakyFiles,
  historyFile,
  readEntries,
  readHistory,
} from './instables.mjs'

// — 1. What a push needs —

export const allGroups = ['static', 'database', 'web', 'browser', 'performance']
/** Groups a push or a pull request may run: Lighthouse has its own weekly workflow. */
export const changeGroups = allGroups.filter((group) => group !== 'performance')

const visitor =
  /^(src\/|public\/|package\.json$|pnpm-lock\.yaml$|next\.config\.|site\.config\.json$|tests\/(e2e|support)\/|tests\/performance|tests\/run\.mjs$|playwright\.config\.|Dockerfile$|\.nvmrc$|tsconfig\.json$|postcss\.config\.)/
/**
 * What only the static group reads: the documentation (format, the tests that cite it), the CI's
 * workflows and actions (actionlint, tests/test_workflows.py), the agents' files and skills.
 */
const staticOnly = /^(docs\/|\.github\/|\.claude\/|[^/]+\.md$)/
/**
 * The browser journeys and their helpers: only the browser group plays them (the static group
 * reads them too); the database and web groups never do (tâche T, 9 December 2026).
 */
const journeysOnly = /^tests\/e2e\//
/** The app a site may add: its own checks live in the static group, and it is not the site. */
const app = /^mobile\//
/** The browser group, split in this many parallel CI jobs. */
export const BROWSER_SHARDS = 3
/**
 * The static group runs as two CI jobs (nœud ci-static-sous-10-min, 11 December 2026: 14.9 min in
 * one job since the pre-lot's checks joined it): part 2 is the node tests with their coverage
 * (7 min on a runner), part 1 everything else (types, lint, the workspaces' checks, the tools).
 * tests/run.mjs splits it with `--shard=1/2` and `--shard=2/2`; locally the group runs whole.
 */
export const STATIC_SHARDS = 2
const modules =
  /^(src\/(modules|app|site)\/|src\/payload\.config\.|tests\/|scripts\/|package\.json$|pnpm-lock\.yaml$)/

/**
 * The workspaces of a repository the site itself does not depend on (its package.json names
 * none of them): `mobile/` and the `packages/*` only the app uses.
 * @param {string} root
 * @returns {(file: string) => boolean}
 */
export function apartFromSite(root) {
  const read = (file) => JSON.parse(readFileSync(join(root, file), 'utf8'))
  const site = read('package.json')
  const used = new Set(
    Object.keys({ ...site.dependencies, ...site.devDependencies, ...site.peerDependencies }),
  )
  const dirs = existsSync(join(root, 'packages'))
    ? readdirSync(join(root, 'packages'), { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => `packages/${entry.name}`)
    : []
  const apart = dirs.filter((dir) => {
    if (!existsSync(join(root, dir, 'package.json'))) return false
    return !used.has(String(read(`${dir}/package.json`).name))
  })
  return (file) => app.test(file) || apart.some((dir) => file.startsWith(`${dir}/`))
}

/**
 * The CI jobs of some groups: the browser group split in BROWSER_SHARDS parts.
 * @param {string[]} groups
 * @returns {string[]}
 */
export function jobs(groups) {
  const parts = new Map([
    ['browser', BROWSER_SHARDS],
    ['static', STATIC_SHARDS],
  ])
  return groups.flatMap((group) => {
    const total = parts.get(group)
    return total
      ? Array.from({ length: total }, (_, index) => `${group} ${index + 1}/${total}`)
      : [group]
  })
}

/**
 * @param {string[] | null} files changed paths, or null when unknown
 * @param {(file: string) => boolean} [apart] what is not the site (by default, mobile/)
 */
export function plan(files, apart = (file) => app.test(file)) {
  if (!files || files.length === 0) return { groups: changeGroups, modules: true, site: true }
  if (files.every((file) => apart(file))) return { groups: ['static'], modules: false, site: false }
  if (files.every((file) => apart(file) || staticOnly.test(file)))
    return { groups: ['static'], modules: false, site: true }
  const rest = files.filter((file) => !apart(file) && !staticOnly.test(file))
  if (rest.every((file) => journeysOnly.test(file)))
    return {
      groups: ['static', 'browser'],
      modules: files.some((file) => modules.test(file)),
      site: true,
    }
  const browser = files.some((file) => visitor.test(file))
  return {
    groups: changeGroups.filter((group) => browser || group !== 'browser'),
    modules: files.some((file) => modules.test(file)),
    site: true,
  }
}

function changedFiles(base) {
  if (!base || /^0+$/.test(base)) return null
  try {
    const output = execFileSync('git', ['diff', '--name-only', base, 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    return output.split('\n').filter(Boolean)
  } catch {
    return null
  }
}

/** `node scripts/moteur.mjs ci <base-sha> | ci --tested` (ci.yml, job `changes`). @param {string[]} args */
function ciMain(args) {
  if (args.includes('--tested')) {
    console.error('This tree already passed every check: no test job, the images are built.')
    console.log('groups=[]\njobs=[]\nmodules=false\nsite=true')
  } else {
    const files = changedFiles(args.find((arg) => !arg.startsWith('--')))
    const { groups, modules: trials, site } = plan(files, apartFromSite('.'))
    console.error(files ? `Changed: ${files.join(', ')}` : 'Changes unknown: everything runs.')
    console.log(`groups=${JSON.stringify(groups)}`)
    console.log(`jobs=${JSON.stringify(jobs(groups))}`)
    console.log(`modules=${trials}`)
    console.log(`site=${site}`)
  }
}

// — 2. The commits already tested —

/** The site's settings of its release and audits (scripts/qualite/audits.mjs, release.mjs). */
const SETTINGS = 'audits.site.json'

/**
 * Whether the site asks `pnpm release --pousser` for a commit the full suite passed on
 * (`release.exigerSuite` in audits.site.json). Off by default: other sites record nothing.
 * @param {string} [cwd]
 */
export function suiteRequired(cwd = '.') {
  const file = join(cwd, SETTINGS)
  if (!existsSync(file)) return false
  return JSON.parse(readFileSync(file, 'utf8')).release?.exigerSuite === true
}

/** How many green commits a repository keeps (the newest ones). */
export const KEPT = 30

const git = (args, cwd) => spawnSync('git', args, { cwd, encoding: 'utf8' })

/**
 * The record of a repository: the machine's history, and the repository's name in it, from its
 * shared git folder.
 * @param {string} cwd
 * @param {string} [dir]
 * @returns {{ file: string, depot: string }}
 */
export function testedRecord(
  cwd,
  dir = process.env.TEST_SUITE_LOCK_DIR ?? join(homedir(), '.cache', 'test-suites'),
) {
  const common = git(['rev-parse', '--git-common-dir'], cwd).stdout.trim()
  const repository = realpathSync(resolve(cwd, common))
  const depot = createHash('sha256').update(repository).digest('hex').slice(0, 16)
  return { file: historyFile(dir), depot }
}

/**
 * The files changed between two commits of a folder's repository, or null when git cannot tell.
 * @param {string} cwd @returns {(from: string, to: string) => string[] | null}
 */
export const diffIn = (cwd) => (from, to) => {
  const files = git(['diff', '--name-only', from, to], cwd)
  return files.status === 0 ? files.stdout.split('\n').filter(Boolean) : null
}

/**
 * Where the working folder is: its commit, and whether anything differs from it.
 * @param {string} cwd
 */
export function workingState(cwd) {
  const head = git(['rev-parse', 'HEAD'], cwd).stdout.trim()
  const changes = git(['status', '--porcelain', '--untracked-files=normal'], cwd).stdout.trim()
  // The files themselves, to say why a run does not count (the lot T's green suite of 9 December
  // 2026 was not recorded, and nothing said which file had changed).
  return { head, clean: changes === '', changes: changes ? changes.split('\n') : [] }
}

/**
 * A record: the commit, when it passed, and for a targeted run the fully tested commit it started
 * from (`base`) and the groups it ran.
 * @typedef {{ commit: string, at?: string, base?: string, groups?: string[] }} Tested
 */

/**
 * The commits of a repository, newest first, one each: its full run if it has one, else its
 * newest targeted run; KEPT of them.
 * @param {{ file: string, depot: string }} record
 * @returns {Tested[]}
 */
export function readTested(record) {
  /** @type {Map<string, Tested>} */
  const byCommit = new Map()
  const entries = readEntries(record.file).filter(
    (entry) =>
      entry.kind === 'suite' &&
      entry.depot === record.depot &&
      typeof entry.commit === 'string' &&
      entry.commit.length === 40,
  )
  // Newest first: the lines are appended in the order the runs ended. A full run of a commit
  // stands for all its groups; runs of some groups of a commit add up (tâche T, décision 1).
  for (const entry of entries.reverse()) {
    const known = byCommit.get(entry.commit)
    const { commit, at, base, groups } = entry
    if (known && !known.groups) continue
    if (!groups) {
      byCommit.set(commit, { commit, at: known?.at ?? at })
      continue
    }
    const all = [...new Set([...(known?.groups ?? []), ...groups])]
    const since = known?.base ?? base
    byCommit.set(commit, {
      commit,
      at: known?.at ?? at,
      ...(since ? { base: since } : {}),
      groups: all,
    })
  }
  return [...byCommit.values()].slice(0, KEPT)
}

/**
 * Notes a commit the full suite passed on, or a targeted run (`target`). A targeted run never
 * replaces the full run of the same commit.
 * @param {{ file: string, depot: string }} record @param {string} commit @param {Date} [now]
 * @param {{ base: string, groups: string[] } | null} [target]
 */
export function recordTested(record, commit, now = new Date(), target = null) {
  if (target && readTested(record).some((entry) => entry.commit === commit && !entry.base)) return
  appendEntries(
    record.file,
    [
      target
        ? { kind: 'suite', depot: record.depot, commit, base: target.base, groups: target.groups }
        : { kind: 'suite', depot: record.depot, commit },
    ],
    now,
  )
}

/** A commit further than this many files from every fully tested one runs the full suite. */
export const TARGET_MAX_FILES = 20

/**
 * What the Lighthouse budget measures: the pages' look and weight. The CI runs it once a week on
 * the release; a targeted run adds it only when the browser group runs and one of these changes.
 */
const appearance =
  /^(src\/app\/|src\/core\/ui\/|src\/site\/|src\/modules\/[^/]+\/ui\/|public\/|next\.config\.|postcss\.config\.|package\.json$|pnpm-lock\.yaml$|tests\/performance)|\.css$/

/**
 * The groups a targeted run needs for the files changed since a fully tested commit: the CI's
 * choice (scripts/ci-changes.mjs), plus the Lighthouse budget when the pages' look may change.
 * No file (the same tree): no group.
 * @param {string[]} files @param {(file: string) => boolean} [apart] what is not the site
 * @returns {string[]}
 */
export function targetedGroups(files, apart) {
  if (!files.length) return []
  const { groups } = plan(files, apart)
  return groups.includes('browser') && files.some((file) => appearance.test(file))
    ? [...groups, 'performance']
    : groups
}

/** @param {(string | Tested)[]} tested @returns {Tested[]} */
const entriesOf = (tested) =>
  tested.map((entry) => (typeof entry === 'string' ? { commit: entry } : entry))

/**
 * What the records say passed, group by group (décision du porteur du 9 décembre 2026, tâche T :
 * « ne pas rejouer un contrôle déjà vert sur le même code ») : a full run, every group of its
 * commit ; a run of some groups (targeted, `--group`, or a suite with reds that went to its end),
 * those groups of its commit.
 * @param {(string | Tested)[]} tested
 * @returns {Map<string, string[]>} by group, the commits it passed on, newest first
 */
export function greenGroups(tested) {
  /** @type {Map<string, string[]>} */
  const green = new Map(allGroups.map((group) => [group, []]))
  for (const { commit, groups } of entriesOf(tested))
    for (const group of groups ?? allGroups) green.get(group)?.push(commit)
  return green
}

/**
 * For each group, whether `head` must run it: from the commit nearest to `head` (the fewest
 * changed files) where the group passed, the files changed since touch it (chosen as in CI,
 * targetedGroups), or there are more than `max`, or none is known here.
 * @param {{ head: string, tested: (string | Tested)[], diff?: (from: string, to: string) => string[] | null,
 *   apart?: (file: string) => boolean, max?: number, ignore?: string[] }} state `ignore`: files
 *   that never count (the day's audits report, for the release)
 * @returns {{ group: string, base: string | null, files: string[] | null, runs: boolean }[]}
 */
export function groupStates({ head, tested, diff, apart, max = TARGET_MAX_FILES, ignore = [] }) {
  return [...greenGroups(tested)].map(([group, commits]) => {
    /** @type {{ base: string, files: string[] } | null} */
    let nearest = null
    for (const commit of commits) {
      const changed = commit === head ? [] : (diff?.(commit, head) ?? null)
      const files = changed && changed.filter((file) => !ignore.includes(file))
      if (files && (!nearest || files.length < nearest.files.length))
        nearest = { base: commit, files }
    }
    const runs =
      !nearest || nearest.files.length > max || targetedGroups(nearest.files, apart).includes(group)
    return { group, base: nearest?.base ?? null, files: nearest?.files ?? null, runs }
  })
}

/**
 * The targeted run `pnpm test` makes on `head`: the groups that must run (groupStates), each from
 * the nearest commit it passed on. Null with the reason when the full suite must run: nothing
 * tested here, `head` itself fully tested (running again is asked for), or every group touched.
 * @param {{ head: string, tested: (string | Tested)[], diff: (from: string, to: string) => string[] | null,
 *   apart?: (file: string) => boolean, max?: number }} state
 * @returns {{ target: { base: string, files: string[], groups: string[],
 *   bases?: Record<string, string> } | null, reason: string }}
 */
export function targetFor({ head, tested, diff, apart, max = TARGET_MAX_FILES }) {
  if (!entriesOf(tested).length)
    return { target: null, reason: 'aucun commit vérifié en entier ici' }
  if (entriesOf(tested).some((entry) => entry.commit === head && !entry.groups))
    return { target: null, reason: `${head.slice(0, 7)} est déjà vérifié en entier` }
  const states = groupStates({ head, tested, diff, apart, max })
  const known = states.filter((state) => state.base !== null && state.files !== null)
  if (!known.length)
    return { target: null, reason: 'aucun commit vérifié en entier connu de git ici' }
  const nearest = known.reduce((best, state) =>
    (state.files?.length ?? 0) < (best.files?.length ?? 0) ? state : best,
  )
  const base = /** @type {string} */ (nearest.base)
  const files = /** @type {string[]} */ (nearest.files)
  if (states.every((state) => state.runs))
    return {
      target: null,
      reason:
        files.length > max
          ? `${String(files.length)} fichiers ont changé depuis ${base.slice(0, 7)}, vérifié en entier (plus de ${String(max)})`
          : `tous les groupes sont touchés depuis leur dernier passage vert`,
    }
  const groups = states.filter((state) => state.runs).map((state) => state.group)
  const others = Object.fromEntries(
    states
      .filter((state) => !state.runs && state.base !== base)
      .map((state) => [state.group, /** @type {string} */ (state.base)]),
  )
  return {
    target: { base, files, groups, ...(Object.keys(others).length ? { bases: others } : {}) },
    reason: `${String(files.length)} fichier(s) depuis ${base.slice(0, 7)}${Object.keys(others).length ? ', d’autres groupes verts plus près' : ', vérifié en entier'}`,
  }
}

/**
 * Whether every group already passed on `head`'s code (groupStates): a full run asked again there
 * runs nothing new (tâche T, étape 5).
 * @param {{ head: string, tested: (string | Tested)[], diff?: (from: string, to: string) => string[] | null,
 *   apart?: (file: string) => boolean }} state
 */
export const alreadyTested = (state) =>
  state.head !== '' && groupStates(state).every((group) => !group.runs)

/**
 * Notes the groups a run passed on `commit` (a run that went to its end, its folder clean and on
 * the same commit from start to end): what the next run, and the release, need not run again.
 * @param {{ file: string, depot: string }} record @param {string} commit @param {string[]} groups
 * @param {Date} [now]
 */
export function recordGroups(record, commit, groups, now = new Date()) {
  if (!groups.length) return
  appendEntries(record.file, [{ kind: 'suite', depot: record.depot, commit, groups }], now)
}

/**
 * Whether a full run counts: every group, no shard, the same commit and a clean tree from its
 * start to its end.
 * @param {{ requested: string | undefined, shard: string | undefined,
 *   before: { head: string, clean: boolean }, after: { head: string, clean: boolean } }} run
 */
export function runCounts({ requested, shard, before, after }) {
  return !requested && !shard && before.clean && after.clean && before.head === after.head
}

/**
 * Why `pnpm release --pousser` refuses, or null: the commit to push must be the working folder's,
 * with nothing changed, and the full suite must have passed on it, or on a commit it differs from
 * by `allowed` files only (the day's audits report, committed after the suite and the audits:
 * first release, 8 December 2026, a full run more for that commit). Never groups inherited or a
 * targeted run (règle du porteur, 10 December 2026: before a release, the full suite, nothing
 * skipped); `pnpm test` takes them, the release does not.
 * @param {{ from: string, head: string, clean: boolean, tested: (string | Tested)[], allowed?: string[],
 *   changedSince?: (commit: string) => string[] | null,
 *   diff?: (from: string, to: string) => string[] | null, apart?: (file: string) => boolean }} state
 *   `diff`: the files between two commits (null when one is unknown here); `changedSince`: between
 *   a commit and `from`, from `diff` by default
 */
export function pushRefusal({
  from,
  head,
  clean,
  tested,
  allowed = [],
  changedSince,
  diff,
  apart,
}) {
  const run = 'Lancer `pnpm test --complet` sur ce commit, puis `pnpm release --pousser`.'
  if (head !== from)
    return `Le commit à pousser (${from.slice(0, 7)}) n’est pas celui du dossier (${head.slice(0, 7)}) : se placer dessus. ${run}`
  if (!clean)
    return `Des fichiers sont modifiés ou non suivis (git status) : committer ou ranger d’abord. ${run}`
  // Règle du porteur, 10 December 2026 (skill release-et-push): before a release's CI, the full
  // suite, nothing skipped. Only a full run counts here, never groups inherited or a targeted run
  // (they are enough for `pnpm test`, groupStates): on this commit, or on one whose files differ
  // by `allowed` only (none: the same tree).
  const full = entriesOf(tested)
    .filter((entry) => !entry.base && !entry.groups)
    .map((entry) => entry.commit)
  if (full.includes(from)) return null
  const since = changedSince ?? (diff ? (commit) => diff(commit, from) : undefined)
  /** @type {{ commit: string, other: string[] } | null} */
  let nearest = null
  if (since)
    for (const commit of full) {
      const changed = since(commit)
      if (!changed) continue
      const other = changed.filter((file) => !allowed.includes(file))
      if (!other.length) return null
      if (!nearest || other.length < nearest.other.length) nearest = { commit, other }
    }
  const after = nearest
    ? ` Depuis ${nearest.commit.slice(0, 7)}, vérifié en entier, ${String(nearest.other.length)} fichier(s) autres que le rapport du jour ont changé (${nearest.other.slice(0, 3).join(', ')}${nearest.other.length > 3 ? ', …' : ''}).`
    : ''
  const partial =
    entriesOf(tested).some((entry) => entry.commit === from) ||
    alreadyTested({ head: from, tested, diff, apart })
      ? ' Il n’a qu’une suite partielle (des groupes, une suite ciblée ou héritée) : une release demande la suite complète, sans rien sauter (règle du porteur, 10 décembre 2026).'
      : ''
  return `La suite complète n’a pas réussi sur ${from.slice(0, 7)}.${partial}${after} ${run}`
}

// — 3. The rodage of the journeys —

/** Passes in a row a journey needs; one seen flaky needs FLAKY_RUNS, to prove it is cured. */
export const RUNS = 2
export const FLAKY_RUNS = 5

/** @param {string} file @param {Set<string>} flaky */
export const runsFor = (file, flaky) => (flaky.has(file) ? FLAKY_RUNS : RUNS)

/** The journeys seen flaky here: the detector's history and tests/INSTABLES.md. */
export function seenFlaky(cwd = '.') {
  let instables = ''
  try {
    instables = readFileSync(join(cwd, 'tests/INSTABLES.md'), 'utf8')
  } catch {
    // No list: the history alone.
  }
  return flakyFiles({ history: readHistory(historyFile()), instables })
}
export { detectFlaky }
const JOURNEY = /^tests\/e2e\/.+\.spec\.ts$/
/**
 * A site's mobile app, if it has one: its Maestro journeys in mobile/e2e/ (a site without that
 * folder has no app rodage, and nothing is said about it).
 */
const APP_FOLDER = 'mobile/e2e'
/** The app launcher's option for the platform (`pnpm test:e2e-app --platform les-deux`). */
export const APP_PLATFORM_OPTION = '--platform'
/** An app journey (not its config, not a shared subflow). */
const APP_JOURNEY = /^mobile\/e2e\/[^/]+\.yaml$/
const APP_CONFIG = 'mobile/e2e/config.yaml'
const APP_SHARED = /^mobile\/e2e\/commun\//
/** The platforms an app journey passes on. */
export const PLATFORMS = /** @type {const} */ (['ios', 'android'])

/** The mode of a site journey's rodage: `pnpm test --comme-ci`. */
export const SITE_MODE = 'comme-ci'

/** @param {string} file */
export const fingerprint = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')

/**
 * The passes in a row of each journey's content under a mode, from the history: the runs of its
 * latest green lines, back to its latest red one.
 * @param {Record<string, any>[]} entries @param {string} mode
 * @returns {Map<string, number>} by content's fingerprint
 */
export function passesInRow(entries, mode) {
  /** @type {Map<string, number>} */
  const passes = new Map()
  for (const entry of entries) {
    if (entry.kind !== 'rodage' || entry.mode !== mode || typeof entry.key !== 'string') continue
    passes.set(
      entry.key,
      entry.outcome === 'expected' ? (passes.get(entry.key) ?? 0) + (Number(entry.runs) || 1) : 0,
    )
  }
  return passes
}

/**
 * Notes that `files`, as they are now, passed `runs` times in a row comme en CI (or failed:
 * `passed` false starts them again from zero).
 * @param {string} history @param {string[]} files @param {number} runs @param {Date} [now]
 * @param {boolean} [passed]
 */
export function recordBrokenIn(history, files, runs, now = new Date(), passed = true) {
  appendEntries(
    history,
    files.map((file) => ({
      kind: 'rodage',
      mode: SITE_MODE,
      file,
      key: fingerprint(file),
      outcome: passed ? 'expected' : 'unexpected',
      runs: passed ? runs : 0,
    })),
    now,
  )
}

/**
 * The files that have not passed their runs (RUNS, FLAKY_RUNS if seen flaky) as they are now.
 * @param {string} history @param {string[]} files @param {Set<string>} [flaky]
 */
export function missingBreakIn(history, files, flaky = new Set()) {
  const passes = passesInRow(readEntries(history), SITE_MODE)
  return files.filter((file) => (passes.get(fingerprint(file)) ?? 0) < runsFor(file, flaky))
}

/** The journeys added or changed since `base` (its merge base), committed or not, still there. */
export function changedJourneys(cwd, base = 'main') {
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' })
  const from = git('merge-base', base, 'HEAD').trim()
  const names = [
    ...git('diff', '--name-only', '--diff-filter=AMR', from).split('\n'),
    ...git('ls-files', '--others', '--exclude-standard').split('\n'),
  ]
  return [...new Set(names.filter((name) => JOURNEY.test(name)))]
    .filter((name) => existsSync(join(cwd, name)))
    .sort()
}

/**
 * An app journey's fingerprint: its content and the shared subflows' (mobile/e2e/commun/, which it
 * may call), so that a changed subflow asks every journey again.
 * @param {string} file the journey's path @param {string} shared the folder of the shared subflows
 */
export function appFingerprint(file, shared = join(dirname(file), 'commun')) {
  const hash = createHash('sha256').update(readFileSync(file))
  const files = existsSync(shared) ? readdirSync(shared).sort() : []
  for (const name of files) hash.update(`\0${name}\0`).update(readFileSync(join(shared, name)))
  return hash.digest('hex')
}

/**
 * Notes one run of the app's journeys on a platform: a journey passed adds one to its passes in a
 * row (as it is now), a journey failed starts again from zero. `fingerprint`, taken when the run
 * started, notes the journey as it was played, not as an edit made during the run left it.
 * @param {string} history @param {string} platform
 * @param {{ file: string, passed: boolean, fingerprint?: string }[]} results @param {Date} [now]
 */
export function recordAppRun(history, platform, results, now = new Date()) {
  appendEntries(
    history,
    results.map(({ file, passed, fingerprint }) => ({
      kind: 'rodage',
      mode: platform,
      file,
      key: fingerprint ?? appFingerprint(file),
      outcome: passed ? 'expected' : 'unexpected',
      runs: passed ? 1 : 0,
    })),
    now,
  )
}

/**
 * The app journeys short of RUNS passes in a row on a platform, as they are now.
 * @param {string} history @param {string[]} files
 * @returns {{ file: string, platform: string, runs: number }[]}
 */
export function missingAppBreakIn(history, files) {
  const entries = readEntries(history)
  const passes = new Map(PLATFORMS.map((platform) => [platform, passesInRow(entries, platform)]))
  return files.flatMap((file) =>
    PLATFORMS.map((platform) => ({
      file,
      platform,
      runs: passes.get(platform)?.get(appFingerprint(file)) ?? 0,
    })).filter(({ runs }) => runs < RUNS),
  )
}

/**
 * The app journeys added or changed since `base`, committed or not: all of them when a shared
 * subflow changed.
 */
export function changedAppJourneys(cwd, base = 'main') {
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' })
  const from = git('merge-base', base, 'HEAD').trim()
  const names = [
    ...git('diff', '--name-only', '--diff-filter=AMR', from).split('\n'),
    ...git('ls-files', '--others', '--exclude-standard').split('\n'),
  ]
  const all = () =>
    readdirSync(join(cwd, APP_FOLDER))
      .map((name) => `mobile/e2e/${name}`)
      .filter((name) => APP_JOURNEY.test(name) && name !== APP_CONFIG)
  const chosen = names.some((name) => APP_SHARED.test(name))
    ? all()
    : names.filter((name) => APP_JOURNEY.test(name) && name !== APP_CONFIG)
  return [...new Set(chosen)].filter((name) => existsSync(join(cwd, name))).sort()
}

/**
 * The app's journeys changed since `base`: each passed RUNS times in a row on both platforms.
 * What is missing is said, with the one command that plays it; it fails only when `required`.
 * @param {string} base @param {boolean} required
 */
function checkApp(base, required) {
  if (!existsSync(APP_FOLDER)) return true
  const journeys = changedAppJourneys('.', base)
  if (!journeys.length) {
    console.log(`Rodage de l'app : aucun parcours nouveau ou modifié depuis ${base}.`)
    return true
  }
  const missing = missingAppBreakIn(historyFile(), journeys)
  if (!missing.length) {
    console.log(
      `Rodage de l'app : ${String(journeys.length)} parcours passé(s) ${String(RUNS)} fois de suite sur iOS et sur Android.`,
    )
    return true
  }
  const say = required ? console.error : console.log
  say(
    required
      ? `Rodage de l'app manquant (${String(RUNS)} passages de suite sur iOS et sur Android) :`
      : `Rodage de l'app à faire (signalé, pas exigé : le gros passage de nuit le fait ; --app l'exige) :`,
  )
  for (const { file, platform, runs } of missing)
    say(`  ${file} sur ${platform} : ${String(runs)} sur ${String(RUNS)}`)
  const names = [...new Set(missing.map((entry) => entry.file))].map((file) =>
    file.replace(/^mobile\/e2e\//, '').replace(/\.yaml$/, ''),
  )
  const platforms = PLATFORMS.filter((platform) =>
    missing.some((entry) => entry.platform === platform),
  )
  say(
    `\npnpm test:e2e-app ${APP_PLATFORM_OPTION} ${platforms.length > 1 ? 'les-deux' : String(platforms[0])} --fois ${String(RUNS)}${names.map((name) => ` --parcours ${name}`).join('')}`,
  )
  return !required
}

/** `node scripts/moteur.mjs rodage [--base=<ref>] [--app]` (the pre-lot, the release). @param {string[]} rest */
function rodageMain(rest) {
  const base = rest.find((arg) => arg.startsWith('--base='))?.slice('--base='.length) ?? 'main'
  const appOk = checkApp(base, rest.includes('--app'))
  const journeys = changedJourneys('.', base)
  const flaky = seenFlaky('.')
  const missing = missingBreakIn(historyFile(), journeys, flaky)
  if (!journeys.length) {
    console.log(`Rodage : aucun parcours du site nouveau ou modifié depuis ${base}.`)
    if (!appOk) process.exitCode = 1
    return
  }
  if (!missing.length) {
    console.log(
      `Rodage : ${journeys.length} parcours passé(s) comme en CI (${RUNS} fois, ${FLAKY_RUNS} s'il a été vu instable).`,
    )
    if (!appOk) process.exitCode = 1
    return
  }
  console.error('Rodage manquant (passages de suite comme en CI) :')
  for (const file of missing)
    console.error(
      `  ${file} : ${String(runsFor(file, flaky))} passages${flaky.has(file) ? ' (vu instable)' : ''}`,
    )
  for (const runs of [RUNS, FLAKY_RUNS]) {
    const these = missing.filter((file) => runsFor(file, flaky) === runs)
    if (these.length)
      console.error(
        `\npnpm test --comme-ci --group=browser --fois=${String(runs)} ${these.join(' ')}`,
      )
  }
  process.exitCode = 1
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [command, ...rest] = process.argv.slice(2)
  if (command === 'ci') ciMain(rest)
  else if (command === 'rodage') rodageMain(rest)
  else {
    console.error(
      'Usage : node scripts/moteur.mjs ci <base>|--tested | rodage [--base=<ref>] [--app]',
    )
    process.exitCode = 2
  }
}
