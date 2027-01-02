/**
 * The general rehearsal: `pnpm test` in a Linux container, as on GitHub's runners, before a push
 * (repasse des outils, morceau 4, 14 December 2026; until then the Mac's processes were slowed by
 * SIGSTOP, which neither showed Linux nor stayed stable):
 *
 *   pnpm test --comme-ci                                              the groups of a pull request
 *   pnpm test --comme-ci --group=browser --fois=2 tests/e2e/sale.spec.ts
 *   pnpm test --comme-ci --group=browser --grep="Comptes de test"
 *   pnpm test --comme-ci --group=static
 *
 * Why: the suites passed on the Mac, then failed on the runners, for reasons of the system (the
 * name of the folder, the planning folder beside it, a git identity, Docker absent), never of the
 * processor. Here:
 *
 * - An image of its own (tests/support/comme-ci.Dockerfile): Playwright's at the repository's
 *   version (Ubuntu, Chromium and its fonts), Node of `.nvmrc`, pnpm of `packageManager`, the
 *   Docker client. Built once per version (its tag is the fingerprint of all that), kept.
 * - A clone of the commit, never the working folder: no `.env`, no folder beside it, untracked
 *   files absent, in a folder named as the repository on GitHub (`/home/runner/work/<nom>/<nom>`).
 * - `--cpus=4`, TZ=UTC, CI=true, no retry: what the runners have. The suite makes its database
 *   through the machine's Docker (its socket), inside this container's network, on 127.0.0.1
 *   (`databaseNetwork`).
 * - `--fois=N`: the browser journeys repeat N times in one run (`--repeat-each`), another group N
 *   times. A journey that passes 2 times (5 if it was seen flaky) is noted for its rodage
 *   (scripts/moteur.mjs).
 *
 * It takes the machine's test lock, as a full suite does, and reports the container's CPU to it
 * every 30 s (`reportWork`): the suite works in Docker's virtual machine, where the gate's `ps` sees
 * only `docker run` waiting. Its green is written in the machine's one
 * place of results (`kind: 'repetition'`, the commit and the groups): `pnpm release --pousser`
 * requires it when the site says so (audits.site.json, release.exigerRepetition). Standard library
 * only.
 */
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { appendEntries, historyFile } from '../../scripts/instables.mjs'
import { recordBrokenIn, runsFor, seenFlaky } from '../../scripts/moteur.mjs'
import { acquireTestLock, forgetWork, reportWork } from '../../scripts/test-lock.mjs'

const GROUPS = ['static', 'database', 'web', 'browser', 'performance']
/** The groups of a pull request's CI (ci.yml), when none is given. */
export const PULL_REQUEST_GROUPS = ['static', 'database', 'web', 'browser']
export const DOCKERFILE = fileURLToPath(new URL('./comme-ci.Dockerfile', import.meta.url))
/** Where the clone sits in the container, as on a runner. */
export const runnerFolder = (/** @type {string} */ name) => `/home/runner/work/${name}/${name}`
/**
 * pnpm's store, kept between rehearsals in a Docker volume (one for every site of the kit). Its own
 * name since the image runs as `runner`: a new volume takes the folder's owner from the image; the
 * old one (`kit-comme-ci-pnpm`) was root's.
 */
export const STORE_VOLUME = 'kit-comme-ci-runner-pnpm'

/**
 * The group of the machine's Docker socket, for `runner` to reach it (--group-add). On Linux, the
 * socket's own group; inside Docker Desktop's machine (macOS, Windows), root's: 0. Pure but for
 * `gidOf`, which reads the socket. @param {string} platform @param {() => number} gidOf
 */
export function socketGroup(platform, gidOf) {
  if (platform !== 'linux') return 0
  try {
    return gidOf()
  } catch {
    return 0
  }
}

/**
 * How the suite's database container is networked (tests/run.mjs): on the machine, its port
 * published on 127.0.0.1; in the rehearsal (`rehearsal`, the container's name), inside the
 * rehearsal's own network, so that the suite reaches it on 127.0.0.1:5432 as a runner does. The
 * host's network of Docker Desktop is its virtual machine's, where the Mac's published ports are
 * refused (first real run), and an address on Docker's network fails the guards that require a
 * local database, the demo's and the administrator's bypass (third real run, 15 December 2026).
 * Pure. @param {string | undefined} rehearsal
 */
export const databaseNetwork = (rehearsal) =>
  rehearsal ? ['--network', `container:${rehearsal}`] : ['-p', '127.0.0.1::5432']

/**
 * Where the suite reaches its database: 127.0.0.1, on the port `docker port` read (`published`),
 * or PostgreSQL's own in the rehearsal (databaseNetwork). Pure.
 * @param {{ rehearsal: string | undefined, published: string }} state
 * @returns {{ host: string, port: string }}
 */
export function databaseEndpoint({ rehearsal, published }) {
  if (rehearsal) return { host: '127.0.0.1', port: '5432' }
  return { host: '127.0.0.1', port: String(published.split(':').at(-1)).trim() }
}

/** The CPU seconds of a container, from its cgroup's `cpu.stat`; null when unreadable. Pure. */
export function cgroupCpuSeconds(/** @type {string} */ stat) {
  const usage = /^usage_usec (\d+)$/m.exec(stat)?.[1]
  return usage === undefined ? null : Number(usage) / 1e6
}

/**
 * The suite's log of a red run, copied out of the clone before it is removed, into the working
 * folder's (first real run, 15 December 2026: the path the suite printed was gone with the clone,
 * and the red's own lines with it). Returns where, or null without one.
 * @param {string} clone @param {string} root
 */
export function keepSuiteLog(clone, root) {
  const log = join(clone, 'node_modules/.cache/suite/suite.log')
  if (!existsSync(log)) return null
  const kept = join(root, 'node_modules/.cache/suite/comme-ci.log')
  mkdirSync(join(root, 'node_modules/.cache/suite'), { recursive: true })
  copyFileSync(log, kept)
  return kept
}

/** @param {string[]} argv */
export function parseArgs(argv) {
  argv = argv.filter((arg) => arg !== '--comme-ci')
  let group
  let times = 1
  let cpus = 4
  let grep
  let end = false
  const files = []
  for (const arg of argv) {
    if (arg === '--au-bout') end = true
    else if (arg.startsWith('--group=')) group = arg.slice('--group='.length)
    else if (arg.startsWith('--fois=')) times = Number(arg.slice('--fois='.length))
    else if (arg.startsWith('--cpus=')) cpus = Number(arg.slice('--cpus='.length))
    else if (arg.startsWith('--grep=')) grep = arg.slice('--grep='.length)
    else if (arg.startsWith('--')) throw new Error(`Option inconnue : ${arg}`)
    else files.push(arg)
  }
  if (group !== undefined && !GROUPS.includes(group)) throw new Error(`Groupe inconnu : ${group}`)
  if (!Number.isInteger(times) || times < 1) throw new Error('--fois=<n> : un entier, 1 ou plus')
  if (!(cpus > 0)) throw new Error('--cpus=<n> : un nombre de processeurs, plus que 0')
  if ((files.length || grep) && group !== 'browser')
    throw new Error(
      'Des fichiers ou --grep : seulement avec --group=browser (les parcours Playwright)',
    )
  return { groups: group ? [group] : PULL_REQUEST_GROUPS, times, cpus, files, grep, end }
}

/**
 * The arguments of tests/run.mjs for one group; Playwright's own after `--`. `end` (--au-bout):
 * every stage and every journey is played, and the run lists all its reds (règle du porteur,
 * 29 December 2026: « on runne tout pour avoir tous les rouges, et on fixe tout d'un coup »);
 * otherwise the first red journey stops the browser group.
 */
export function suiteArgs({ group, times, files, grep, end = false }) {
  const args = ['tests/run.mjs', `--group=${group}`, ...(end ? ['--au-bout'] : [])]
  if (group !== 'browser') return args
  return [
    ...args,
    '--',
    `--repeat-each=${times}`,
    '--retries=0',
    ...(end ? [] : ['--max-failures=1']),
    ...files,
    ...(grep ? [`--grep=${grep}`] : []),
  ]
}

/** A word of the shell, quoted. */
const quote = (/** @type {string} */ word) =>
  /^[\w./=:@-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`

/**
 * What the container runs: the install a runner makes, then each group in turn (another group N
 * times), stopping at the first red one, or going on to the end with --au-bout.
 * @param {{ groups: string[], times: number, files: string[], grep?: string | undefined }} options
 */
export function insideScript({ groups, times, files, grep, end = false }) {
  const runs = groups.flatMap((group) =>
    Array.from({ length: group === 'browser' ? 1 : times }, () =>
      ['node', ...suiteArgs({ group, times, files, grep, end })].map(quote).join(' '),
    ),
  )
  return [
    'set -euo pipefail',
    `pnpm config set store-dir /pnpm-store >/dev/null`,
    'pnpm install --frozen-lockfile --prefer-offline',
    // --au-bout: a red group is noted, the next ones still run, and the run ends red.
    ...(end ? ['red=0', ...runs.map((run) => `${run} || red=1`), 'exit "$red"'] : runs),
  ].join('\n')
}

/**
 * What the image is made of: its Dockerfile, Node of `.nvmrc`, pnpm of `packageManager`, the
 * installed Playwright. Read in `root`, the working folder.
 * @param {string} root
 * @returns {{ dockerfile: string, node: string, pnpm: string, playwright: string }}
 */
export function imageInputs(root, dockerfile = DOCKERFILE) {
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const pnpm = /^pnpm@([\w.-]+)/.exec(manifest.packageManager ?? '')?.[1]
  if (!pnpm) throw new Error('package.json : packageManager « pnpm@<version> » manque.')
  const playwrightManifest = join(root, 'node_modules/@playwright/test/package.json')
  if (!existsSync(playwrightManifest))
    throw new Error('@playwright/test absent de node_modules : lancer pnpm install.')
  return {
    dockerfile: readFileSync(dockerfile, 'utf8'),
    node: readFileSync(join(root, '.nvmrc'), 'utf8').trim().replace(/^v/, ''),
    pnpm,
    playwright: String(JSON.parse(readFileSync(playwrightManifest, 'utf8')).version),
  }
}

/** The image's tag: the fingerprint of what it is made of. Pure. */
export function imageTag(/** @type {ReturnType<typeof imageInputs>} */ inputs) {
  const hash = createHash('sha256')
  for (const key of ['dockerfile', 'node', 'pnpm', 'playwright']) hash.update(`${inputs[key]}\0`)
  return `kit-comme-ci:${hash.digest('hex').slice(0, 16)}`
}

/** The repository's name on GitHub, from its remote (`…/<nom>.git`), else the folder's. Pure. */
export function repositoryName(remote, folder) {
  const name = /([^/:]+?)(?:\.git)?\/?$/.exec(remote.trim())?.[1]
  return name || basename(folder)
}

/** The rehearsal's shared memory (/dev/shm), as big as the browsers of the journeys need. */
export const SHM_SIZE = '2g'

/**
 * `docker run`'s arguments. Pure.
 * @param {{ image: string, clone: string, name: string, cpus: number, times: number,
 *   groups: string[], script: string, container: string, socketGroup: number }} options
 *   `container`: its name; `socketGroup`: the Docker socket's group (socketGroup)
 */
export function dockerRunArgs({
  image,
  clone,
  name,
  cpus,
  times,
  groups,
  script,
  container,
  socketGroup: socket,
}) {
  const folder = runnerFolder(name)
  return [
    'run',
    '--rm',
    '--init',
    '--name',
    container,
    `--cpus=${String(cpus)}`,
    // Chromium's shared memory: Docker gives 64 Mo by default, and a heavy page fills it, the
    // page then dies (« Target crashed », parcours-argent, 22 December 2026). GitHub's runners have
    // far more: without it, the rehearsal failed where the CI passes.
    `--shm-size=${SHM_SIZE}`,
    '-v',
    '/var/run/docker.sock:/var/run/docker.sock',
    '--group-add',
    String(socket),
    '-v',
    `${clone}:${folder}`,
    '-v',
    `${STORE_VOLUME}:/pnpm-store`,
    '-w',
    folder,
    '-e',
    'CI=true',
    '-e',
    'TZ=UTC',
    '-e',
    `TEST_COMME_CI=${String(cpus)}`,
    // Its name: the suite's database joins its network (databaseNetwork).
    '-e',
    `TEST_COMME_CI_CONTAINER=${container}`,
    // The journeys repeated: the hang guards of tests/run.mjs wait as much longer.
    '-e',
    `TEST_PATIENCE=${String(groups.includes('browser') ? times : 1)}`,
    image,
    'bash',
    '-c',
    script,
  ]
}

/** @param {string} command @param {string[]} args @param {import('node:child_process').SpawnSyncOptions} [options] */
function must(command, args, options = {}) {
  const done = spawnSync(command, args, { encoding: 'utf8', ...options })
  if (done.status !== 0)
    throw new Error(`${command} ${args.join(' ')} : ${String(done.stderr || done.error || '')}`)
  return String(done.stdout ?? '').trim()
}

/**
 * The commit the rehearsal plays: HEAD when the folder is clean; otherwise a commit of its own of
 * the working folder (its modified and new files, the ignored ones left out), made through a
 * temporary index on top of HEAD: no branch moves, the folder's index and files stay as they are
 * (seen in a site, 30 December 2026: the commit without the work in progress was played, and its journeys noted).
 * @param {string} root
 */
export function workingCommit(root) {
  const head = must('git', ['-C', root, 'rev-parse', 'HEAD'])
  if (!must('git', ['-C', root, 'status', '--porcelain'])) return head
  const folder = mkdtempSync(join(tmpdir(), 'comme-ci-index-'))
  const env = { ...process.env, GIT_INDEX_FILE: join(folder, 'index') }
  try {
    must('git', ['-C', root, 'read-tree', head], { env })
    must('git', ['-C', root, 'add', '--all'], { env })
    const tree = must('git', ['-C', root, 'write-tree'], { env })
    return must(
      'git',
      ['-C', root, 'commit-tree', tree, '-p', head, '-m', 'comme-ci : le dossier de travail'],
      {
        env: {
          ...env,
          GIT_AUTHOR_NAME: env.GIT_AUTHOR_NAME ?? 'comme-ci',
          GIT_AUTHOR_EMAIL: env.GIT_AUTHOR_EMAIL ?? 'comme-ci@localhost',
          GIT_COMMITTER_NAME: env.GIT_COMMITTER_NAME ?? 'comme-ci',
          GIT_COMMITTER_EMAIL: env.GIT_COMMITTER_EMAIL ?? 'comme-ci@localhost',
        },
      },
    )
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

/**
 * The commit alone in `clone`, with its own .git as a runner's checkout has, and the remote of
 * GitHub as origin. A detached commit is reached by a ref of a moment, removed after.
 * origin/main too, as ci.yml fetches it after its checkout, for the checks that compare with
 * production (a site's migrations, ENV-008): the working folder's origin/main, the last main
 * fetched from GitHub, never its local main, which may be ahead (release of 29 December 2026: the
 * check was skipped in the container, and the rehearsal stopped at static). None when the folder
 * has never fetched it, as before.
 * @param {string} root @param {string} commit @param {string} clone @param {string} remote
 */
export function cloneCommit(root, commit, clone, remote) {
  const ref = `refs/comme-ci/${String(process.pid)}`
  const production = 'refs/remotes/origin/main'
  const hasProduction =
    spawnSync('git', ['-C', root, 'rev-parse', '--verify', '--quiet', production], {
      stdio: 'ignore',
    }).status === 0
  must('git', ['-C', root, 'update-ref', ref, commit])
  try {
    must('git', ['init', '--quiet', clone])
    must('git', ['-C', clone, 'fetch', '--quiet', '--no-tags', root, ref])
    must('git', ['-C', clone, 'checkout', '--quiet', '--detach', 'FETCH_HEAD'])
    if (remote) must('git', ['-C', clone, 'remote', 'add', 'origin', remote])
    if (hasProduction)
      must('git', [
        '-C',
        clone,
        'fetch',
        '--quiet',
        '--no-tags',
        root,
        `+${production}:${production}`,
      ])
  } finally {
    must('git', ['-C', root, 'update-ref', '-d', ref])
  }
}

/** The image, built if this version is not on the machine yet. */
function ensureImage(inputs) {
  const tag = imageTag(inputs)
  if (spawnSync('docker', ['image', 'inspect', tag], { stdio: 'ignore' }).status === 0) return tag
  console.log(`Image ${tag} à construire (une fois par version de Node, pnpm et Playwright)…`)
  const built = spawnSync(
    'docker',
    [
      'build',
      '-t',
      tag,
      '--build-arg',
      `PLAYWRIGHT_VERSION=${inputs.playwright}`,
      '--build-arg',
      `NODE_VERSION=${inputs.node}`,
      '--build-arg',
      `PNPM_VERSION=${inputs.pnpm}`,
      // The Dockerfile on stdin, no context: it copies nothing from the machine.
      '-',
    ],
    { input: inputs.dockerfile, stdio: ['pipe', 'inherit', 'inherit'] },
  )
  if (built.status !== 0) throw new Error(`Construction de l’image ${tag} en échec.`)
  return tag
}

/**
 * `docker stop`'s arguments for the rehearsal's own container: a signal to docker run reaches
 * tini, then the container's bash, which waits for its command to end (15 December 2026). Pure.
 * @param {string} container
 */
export const stopArgs = (container) => ['stop', '--time', '10', container]

/**
 * One run of the container; resolves to its exit code. Every 30 s, its CPU so far is reported to
 * the machine's lock, as the work of this process.
 */
function runContainer(args, container) {
  const child = spawn('docker', args, { stdio: 'inherit' })
  const sample = () => {
    const reader = spawn('docker', ['exec', container, 'cat', '/sys/fs/cgroup/cpu.stat'], {
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    let stat = ''
    reader.stdout.on('data', (chunk) => (stat += String(chunk)))
    reader.once('error', () => {})
    reader.once('exit', () => {
      const seconds = cgroupCpuSeconds(stat)
      if (seconds !== null) reportWork(seconds)
    })
  }
  const sampling = setInterval(sample, 30_000)
  // A Ctrl-C, or the gate taking the place back (SIGTERM): the container itself is stopped.
  const stopContainer = () => void spawn('docker', stopArgs(container), { stdio: 'ignore' })
  const onInt = stopContainer
  const onTerm = stopContainer
  process.once('SIGINT', onInt)
  process.once('SIGTERM', onTerm)
  return new Promise((done) =>
    child.once('exit', (code, signalName) => {
      clearInterval(sampling)
      process.removeListener('SIGINT', onInt)
      process.removeListener('SIGTERM', onTerm)
      done(code ?? (signalName ? 1 : 0))
    }),
  )
}

/**
 * What the rehearsal asks the machine's gate: its name and its groups, so a browser rehearsal is
 * weighed as a browser suite, as tests/run.mjs asks for the other modes.
 * @param {ReturnType<typeof parseArgs>} options
 */
export function lockRequest(options) {
  return {
    name: `pnpm test --comme-ci ${options.groups.join(',')} (répétition Linux)`,
    groups: options.groups,
  }
}

/**
 * The journeys whose rodage this rehearsal notes (scripts/moteur.mjs): the browser files it was
 * given, without --grep. The working folder is what is played (workingCommit), so what is noted
 * is what ran.
 * @param {ReturnType<typeof parseArgs>} options
 */
export function rodageFiles(options) {
  if (!options.groups.includes('browser') || options.grep) return []
  return options.files
}

/**
 * `pnpm test --comme-ci …`: the suite in a Linux container, on a clone of the working folder
 * (workingCommit). Resolves to the
 * exit code. @param {string[]} argv the runner's own arguments
 */
export async function commeCi(argv) {
  const options = parseArgs(argv)
  const root = process.cwd()
  const commit = workingCommit(root)
  if (commit !== must('git', ['rev-parse', 'HEAD']))
    console.log(
      'Le dossier a des changements pas encore committés : la répétition les joue, dans un commit à elle.',
    )
  const noted = rodageFiles(options)
  const remote = spawnSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' })
  const name = repositoryName(remote.status === 0 ? remote.stdout : '', root)
  const release = await acquireTestLock(lockRequest(options))
  const parent = mkdtempSync(join(tmpdir(), 'comme-ci-'))
  const clone = join(parent, name)
  const container = `kit-comme-ci-${String(process.pid)}`
  const start = Date.now()
  try {
    const image = ensureImage(imageInputs(root))
    cloneCommit(root, commit, clone, remote.status === 0 ? remote.stdout.trim() : '')
    console.log(
      `Répétition Linux : ${commit.slice(0, 7)} dans ${runnerFolder(name)}, ${String(options.cpus)} CPU, ` +
        `TZ=UTC, CI, sans relance, groupes ${options.groups.join(', ')}, ${String(options.times)} fois.`,
    )
    const code = await runContainer(
      dockerRunArgs({
        image,
        clone,
        name,
        container,
        ...options,
        script: insideScript(options),
        socketGroup: socketGroup(process.platform, () => statSync('/var/run/docker.sock').gid),
      }),
      container,
    )
    const minutes = ((Date.now() - start) / 60000).toFixed(1)
    if (code !== 0) {
      const kept = keepSuiteLog(clone, root)
      console.error(
        `\nÉchec de la répétition Linux (${minutes} min).${kept ? ` Journal de la suite gardé : ${kept}` : ''}`,
      )
      // The journeys of a red run start their passes in a row again from zero (scripts/moteur.mjs).
      if (noted.length) recordBrokenIn(historyFile(), noted, 0, new Date(), false)
      return code
    }
    console.log(`\nRépétition Linux : vert, ${String(options.times)} fois (${minutes} min).`)
    // A whole group's green, for the release (a few journeys or a --grep prove nothing of it).
    if (!options.files.length && !options.grep && options.times === 1)
      appendEntries(historyFile(), [
        { kind: 'repetition', commit, groups: options.groups, minutes: Number(minutes) },
      ])
    if (noted.length) {
      recordBrokenIn(historyFile(), noted, options.times)
      const flaky = seenFlaky('.')
      const done = noted.filter((file) => options.times >= runsFor(file, flaky))
      if (done.length) console.log(`Rodage noté pour : ${done.join(', ')}.`)
      for (const file of noted.filter((each) => !done.includes(each)))
        console.log(
          `Rodage pas encore atteint pour ${file} : ${String(runsFor(file, flaky))} passages de suite (vu instable).`,
        )
    }
    return 0
  } finally {
    forgetWork()
    release()
    rmSync(parent, { recursive: true, force: true })
  }
}

/**
 * Why the release may not leave without its rehearsal: no green `kind: 'repetition'` for the
 * commit that leaves covering every group of a pull request; null when it may. Pure.
 * @param {{ required: boolean, commit: string, entries: Record<string, any>[] }} state
 * @returns {string | null}
 */
export function rehearsalRefusal({ required, commit, entries }) {
  if (!required) return null
  const covered = new Set(
    entries
      .filter((entry) => entry.kind === 'repetition' && entry.commit === commit)
      .flatMap((entry) => entry.groups ?? []),
  )
  const missing = PULL_REQUEST_GROUPS.filter((group) => !covered.has(group))
  if (!missing.length) return null
  return `La répétition Linux n’a pas de vert pour le commit qui part (${commit.slice(0, 7)}) : ${missing.join(', ')}. Lancer \`pnpm test --comme-ci\` sur ce commit, corriger ce qui est rouge, et relancer pnpm release.`
}
