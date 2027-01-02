// tests/support/comme-ci.mjs (`pnpm test --comme-ci`): the general rehearsal, `pnpm test` in a Linux
// container on a clone of the commit, as on GitHub's runners (repasse des outils, morceau 4,
// 14 December 2026). Its pure parts: the options, what the container runs, the image's tag, the
// folder's name, `docker run`'s arguments, and what the release requires of it.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  DOCKERFILE,
  PULL_REQUEST_GROUPS,
  cgroupCpuSeconds,
  cloneCommit,
  databaseEndpoint,
  databaseNetwork,
  dockerRunArgs,
  socketGroup,
  imageInputs,
  imageTag,
  insideScript,
  keepSuiteLog,
  lockRequest,
  stopArgs,
  parseArgs,
  rehearsalRefusal,
  repositoryName,
  rodageFiles,
  runnerFolder,
  suiteArgs,
  workingCommit,
} from '../tests/support/comme-ci.mjs'

void test('without a group, the groups of a pull request; files and --grep with browser only', () => {
  assert.deepEqual(parseArgs(['--comme-ci']), {
    groups: ['static', 'database', 'web', 'browser'],
    times: 1,
    cpus: 4,
    files: [],
    grep: undefined,
    end: false,
  })
  assert.throws(() => parseArgs(['--group=lighthouse']), /Groupe inconnu : lighthouse/)
  assert.throws(() => parseArgs(['--group=static', '--fois=0']), /--fois=<n>/)
  assert.throws(() => parseArgs(['--group=static', '--cpus=x']), /--cpus=<n>/)
  assert.throws(() => parseArgs(['--group=static', '--vite']), /Option inconnue : --vite/)
  assert.throws(() => parseArgs(['tests/e2e/site.spec.ts']), /seulement avec --group=browser/)
  assert.deepEqual(
    parseArgs(['--group=browser', '--fois=5', '--grep=Comptes de test', 'tests/e2e/site.spec.ts']),
    {
      groups: ['browser'],
      times: 5,
      cpus: 4,
      files: ['tests/e2e/site.spec.ts'],
      grep: 'Comptes de test',
      end: false,
    },
  )
})

void test('--au-bout plays every group and every journey, and lists all the reds', () => {
  // Règle du porteur, 29 December 2026: the rehearsal gives all its reds at once.
  const options = parseArgs(['--au-bout'])
  assert.equal(options.end, true)
  const lines = insideScript(options).split('\n')
  assert.deepEqual(
    lines.filter(
      (line) => line.startsWith('node ') || line.startsWith('red=') || line.startsWith('exit'),
    ),
    [
      'red=0',
      'node tests/run.mjs --group=static --au-bout || red=1',
      'node tests/run.mjs --group=database --au-bout || red=1',
      'node tests/run.mjs --group=web --au-bout || red=1',
      'node tests/run.mjs --group=browser --au-bout -- --repeat-each=1 --retries=0 || red=1',
      'exit "$red"',
    ],
  )
  assert.doesNotMatch(insideScript(parseArgs(['--au-bout', '--group=browser'])), /--max-failures/)
})

void test('the container installs as a runner, then plays each group in turn, the first red stops', () => {
  const script = insideScript(parseArgs([]))
  const lines = script.split('\n')
  assert.equal(lines[0], 'set -euo pipefail')
  assert.ok(lines.includes('pnpm install --frozen-lockfile --prefer-offline'))
  assert.deepEqual(
    lines.filter((line) => line.startsWith('node ')),
    [
      'node tests/run.mjs --group=static',
      'node tests/run.mjs --group=database',
      'node tests/run.mjs --group=web',
      // No retry: a journey that passes only the second time is seen.
      'node tests/run.mjs --group=browser -- --repeat-each=1 --retries=0 --max-failures=1',
    ],
  )
  // The browser journeys repeat inside one Playwright run, without retry; a --grep is quoted.
  const browser = insideScript(
    parseArgs(['--group=browser', '--fois=2', '--grep=Comptes de test', 'tests/e2e/sale.spec.ts']),
  )
  assert.match(
    browser,
    /^node tests\/run\.mjs --group=browser -- --repeat-each=2 --retries=0 --max-failures=1 tests\/e2e\/sale\.spec\.ts '--grep=Comptes de test'$/m,
  )
  // Another group runs N times.
  assert.equal(
    insideScript(parseArgs(['--group=web', '--fois=3'])).match(/--group=web/g)?.length,
    3,
  )
  assert.deepEqual(suiteArgs({ group: 'web', times: 3, files: [], grep: undefined }), [
    'tests/run.mjs',
    '--group=web',
  ])
})

void test('the image is tagged by its Dockerfile and the versions of Node, pnpm and Playwright', () => {
  const root = mkdtempSync(join(tmpdir(), 'comme-ci-image-'))
  try {
    writeFileSync(join(root, 'package.json'), JSON.stringify({ packageManager: 'pnpm@11.28.2' }))
    writeFileSync(join(root, '.nvmrc'), 'v24.23.0\n')
    mkdirSync(join(root, 'node_modules/@playwright/test'), { recursive: true })
    writeFileSync(
      join(root, 'node_modules/@playwright/test/package.json'),
      JSON.stringify({ version: '1.64.1' }),
    )
    const inputs = imageInputs(root)
    assert.deepEqual(
      { node: inputs.node, pnpm: inputs.pnpm, playwright: inputs.playwright },
      { node: '24.23.0', pnpm: '11.28.2', playwright: '1.64.1' },
    )
    assert.equal(inputs.dockerfile, readFileSync(DOCKERFILE, 'utf8'))
    const tag = imageTag(inputs)
    assert.match(tag, /^kit-comme-ci:[0-9a-f]{16}$/)
    assert.equal(imageTag({ ...inputs }), tag)
    assert.notEqual(imageTag({ ...inputs, playwright: '1.65.0' }), tag)
    assert.notEqual(imageTag({ ...inputs, dockerfile: `${inputs.dockerfile}\n` }), tag)
    writeFileSync(join(root, 'package.json'), '{}')
    assert.throws(() => imageInputs(root), /packageManager/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

void test('the Dockerfile starts from Playwright’s image at the given version, with Node and pnpm', () => {
  const dockerfile = readFileSync(DOCKERFILE, 'utf8')
  assert.match(
    dockerfile,
    /^FROM mcr\.microsoft\.com\/playwright:v\$\{PLAYWRIGHT_VERSION\}-noble$/m,
  )
  for (const arg of ['PLAYWRIGHT_VERSION', 'NODE_VERSION', 'PNPM_VERSION'])
    assert.match(dockerfile, new RegExp(`^ARG ${arg}$`, 'm'))
  // The suite's database comes from the machine's Docker: its client is in the image.
  assert.match(dockerfile, /docker\/docker/)
  // The runner's system tools that Playwright's image lacks: the Metro probe calls lsof
  // (scripts/metro.mjs), the first real run stopped on it (15 December 2026).
  const installed = /apt-get install[^;]*/.exec(dockerfile)?.[0] ?? ''
  for (const tool of ['lsof', 'procps', 'jq', 'unzip', 'zip', 'rsync', 'file'])
    assert.match(installed, new RegExp(`\\b${tool}\\b`), tool)
  // Docker Compose, as on the runners: the deployment's tests read its configuration
  // (tests/test_preprod_site.py; second real run, 15 December 2026).
  assert.match(dockerfile, /cli-plugins\/docker-compose/)
})

void test('the clone sits where a runner checks out, named as the repository on GitHub', () => {
  assert.equal(repositoryName('git@github.com:Owner/site-starter.git\n', '/x/y'), 'site-starter')
  assert.equal(repositoryName('https://github.com/Owner/mon-site', '/x/y'), 'mon-site')
  assert.equal(repositoryName('', '/Users/me/worktrees/branch-x'), 'branch-x')
  assert.equal(runnerFolder('mon-site'), '/home/runner/work/mon-site/mon-site')
})

void test('docker run: 4 CPU, UTC, CI, the machine’s Docker, the clone, the kept store, Chromium’s shared memory', () => {
  const args = dockerRunArgs({
    image: 'kit-comme-ci:abc',
    clone: '/tmp/comme-ci-1/mon-site',
    name: 'mon-site',
    cpus: 4,
    times: 2,
    groups: ['browser'],
    script: 'echo ok',
    container: 'kit-comme-ci-42',
    socketGroup: 0,
  })
  const joined = args.join(' ')
  for (const part of [
    '--rm',
    '--cpus=4',
    '/var/run/docker.sock:/var/run/docker.sock',
    '/tmp/comme-ci-1/mon-site:/home/runner/work/mon-site/mon-site',
    'kit-comme-ci-runner-pnpm:/pnpm-store',
    // Not root (Trivy DS-0002): the user `runner` joins the group of the machine's Docker socket.
    '--group-add 0',
    'CI=true',
    'TZ=UTC',
    'TEST_PATIENCE=2',
    // Named: its CPU is read while it works, for the machine's gate.
    '--name kit-comme-ci-42',
    // Its name, for the suite's database to join its network.
    'TEST_COMME_CI_CONTAINER=kit-comme-ci-42',
    // 2 Go of /dev/shm, not Docker's 64 Mo: Chromium's page died on a heavy one (« Target
    // crashed », 22 December 2026), where GitHub's runners have far more.
    '--shm-size=2g',
  ])
    assert.ok(joined.includes(part), part)
  assert.deepEqual(args.slice(-4), ['kit-comme-ci:abc', 'bash', '-c', 'echo ok'])
  assert.equal(args[args.indexOf('-w') + 1], '/home/runner/work/mon-site/mon-site')
  // No file of the machine but the clone: no .env, no folder beside it.
  assert.equal(args.filter((arg) => arg === '-v').length, 3)
  // Docker's own network, not the host's: on Docker Desktop the host's network is the virtual
  // machine's, where a port published on the Mac is refused (first real run, 15 December 2026).
  assert.ok(!args.some((arg) => arg.startsWith('--network')), joined)
})

void test('the database: its published port on the machine; in the rehearsal, on its own loopback', () => {
  // On the machine: a port published on 127.0.0.1, read back from `docker port`.
  assert.deepEqual(databaseNetwork(undefined), ['-p', '127.0.0.1::5432'])
  assert.deepEqual(databaseEndpoint({ rehearsal: undefined, published: '127.0.0.1:55001\n' }), {
    host: '127.0.0.1',
    port: '55001',
  })
  // In the rehearsal, the database joins the rehearsal's container network: the suite reaches it
  // on 127.0.0.1:5432, as a runner does, and the guards that require a local database (the demo,
  // the administrator's bypass) see one (third real run, 15 December 2026).
  assert.deepEqual(databaseNetwork('kit-comme-ci-42'), ['--network', 'container:kit-comme-ci-42'])
  assert.deepEqual(databaseEndpoint({ rehearsal: 'kit-comme-ci-42', published: '' }), {
    host: '127.0.0.1',
    port: '5432',
  })
})

void test('the release requires a green rehearsal of every group, on the commit that leaves', () => {
  const commit = 'a'.repeat(40)
  assert.equal(rehearsalRefusal({ required: false, commit, entries: [] }), null)
  assert.match(
    rehearsalRefusal({ required: true, commit, entries: [] }) ?? '',
    /static, database, web, browser\. Lancer `pnpm test --comme-ci`/,
  )
  const whole = { kind: 'repetition', commit, groups: PULL_REQUEST_GROUPS }
  assert.equal(rehearsalRefusal({ required: true, commit, entries: [whole] }), null)
  // Green group by group counts too; another commit's does not.
  const byGroup = PULL_REQUEST_GROUPS.map((group) => ({
    kind: 'repetition',
    commit,
    groups: [group],
  }))
  assert.equal(rehearsalRefusal({ required: true, commit, entries: byGroup }), null)
  assert.match(
    rehearsalRefusal({
      required: true,
      commit,
      entries: [{ ...whole, commit: 'b'.repeat(40) }, byGroup[0] ?? {}],
    }) ?? '',
    /database, web, browser/,
  )
})

void test('the container’s work is read from its cgroup, in seconds of CPU', () => {
  assert.equal(
    cgroupCpuSeconds('usage_usec 12500000\nuser_usec 9000000\nsystem_usec 3500000\n'),
    12.5,
  )
  assert.equal(cgroupCpuSeconds(''), null)
  assert.equal(cgroupCpuSeconds('Error: No such container'), null)
})

void test('a red rehearsal keeps the suite’s log, out of the clone it removes', () => {
  const root = mkdtempSync(join(tmpdir(), 'comme-ci-root-'))
  const clone = mkdtempSync(join(tmpdir(), 'comme-ci-clone-'))
  try {
    assert.equal(keepSuiteLog(clone, root), null)
    mkdirSync(join(clone, 'node_modules/.cache/suite'), { recursive: true })
    writeFileSync(join(clone, 'node_modules/.cache/suite/suite.log'), 'le rouge entier\n')
    const kept = keepSuiteLog(clone, root)
    assert.equal(kept, join(root, 'node_modules/.cache/suite/comme-ci.log'))
    assert.equal(readFileSync(kept, 'utf8'), 'le rouge entier\n')
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(clone, { recursive: true, force: true })
  }
})

void test('a signal to the rehearsal stops its container, not only the docker client', () => {
  // SIGINT or SIGTERM (a Ctrl-C, the gate taking the place back) reached docker run, then tini,
  // then the container's bash, which waits for its command: the container went on (15 December
  // 2026). The launcher stops its own container by name.
  assert.deepEqual(stopArgs('kit-comme-ci-42'), ['stop', '--time', '10', 'kit-comme-ci-42'])
})

void test('the image runs as `runner`, never root (Trivy DS-0002), with its store and folder its own', () => {
  const dockerfile = readFileSync(DOCKERFILE, 'utf8')
  const users = [...dockerfile.matchAll(/^USER\s+(\S+)/gm)].map((found) => found[1])
  assert.equal(users.at(-1), 'runner')
  assert.match(dockerfile, /chown runner:runner \/pnpm-store \/home\/runner\/work/)
})

void test('the socket’s group: the file’s own on Linux, 0 inside Docker Desktop’s machine', () => {
  assert.equal(
    socketGroup('linux', () => 998),
    998,
  )
  assert.equal(
    socketGroup('darwin', () => 20),
    0,
  )
  // No socket on a Linux machine: root's group, as Docker would give it.
  assert.equal(
    socketGroup('linux', () => {
      throw new Error('ENOENT')
    }),
    0,
  )
})

void test('the clone has origin/main as the working folder last fetched it, never the local main ahead of it, as ci.yml fetches it', () => {
  const parent = mkdtempSync(join(tmpdir(), 'comme-ci-clone-'))
  const git = (cwd: string, ...args: string[]) => {
    const done = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' })
    assert.equal(done.status, 0, done.stderr)
    return done.stdout.trim()
  }
  try {
    const root = join(parent, 'site')
    mkdirSync(root)
    git(root, 'init', '--quiet', '--initial-branch=main')
    git(root, 'config', 'user.email', 'kit@example.test')
    git(root, 'config', 'user.name', 'Kit')
    const commit = (message: string) => {
      writeFileSync(join(root, 'file.txt'), message)
      git(root, 'add', 'file.txt')
      git(root, 'commit', '--quiet', '-m', message)
      return git(root, 'rev-parse', 'HEAD')
    }
    const production = commit('production')
    git(root, 'update-ref', 'refs/remotes/origin/main', production)
    commit('local main, not pushed')
    git(root, 'switch', '--quiet', '-c', 'release')
    const tested = commit('the release')
    const clone = join(parent, 'clone')
    cloneCommit(root, tested, clone, 'https://example.test/site.git')
    assert.equal(git(clone, 'rev-parse', 'HEAD'), tested)
    assert.equal(git(clone, 'rev-parse', 'refs/remotes/origin/main'), production)
    assert.equal(git(clone, 'remote', 'get-url', 'origin'), 'https://example.test/site.git')
    assert.equal(git(root, 'for-each-ref', 'refs/comme-ci'), '', 'no ref of a moment left behind')

    // A folder that never fetched origin: the clone has no origin/main, as before.
    git(root, 'update-ref', '-d', 'refs/remotes/origin/main')
    const bare = join(parent, 'bare')
    cloneCommit(root, tested, bare, '')
    assert.equal(git(bare, 'for-each-ref', 'refs/remotes'), '')
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
})

void test('the rodage is noted for the browser files played, never for a --grep or another group', () => {
  const browser = parseArgs(['--group=browser', '--fois=2', 'tests/e2e/a.spec.ts'])
  assert.deepEqual(rodageFiles(browser), ['tests/e2e/a.spec.ts'])
  assert.deepEqual(rodageFiles(parseArgs(['--group=browser', '--grep=BIL'])), [])
  assert.deepEqual(rodageFiles(parseArgs(['--group=static'])), [])
  assert.deepEqual(rodageFiles(parseArgs(['--group=browser'])), [])
})

void test('the rehearsal plays the working folder: its modified and new files in a commit of its own, HEAD, the branch and the index untouched', () => {
  // Seen in a site (30 December 2026): the rehearsal played the commit without the files
  // modified, and still noted their journeys rodé: a setup that could not pass entered main.
  const root = mkdtempSync(join(tmpdir(), 'comme-ci-dossier-'))
  const git = (...args: string[]) => {
    const done = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' })
    assert.equal(done.status, 0, done.stderr)
    return done.stdout.trim()
  }
  try {
    git('init', '--quiet', '-b', 'main')
    git('config', 'user.email', 'kit@example.test')
    git('config', 'user.name', 'Kit')
    writeFileSync(join(root, 'a.txt'), 'avant\n')
    writeFileSync(join(root, '.gitignore'), 'secret.env\n')
    git('add', '-A')
    git('commit', '--quiet', '-m', 'un')
    const head = git('rev-parse', 'HEAD')
    // Clean: the commit itself.
    assert.equal(workingCommit(root), head)
    writeFileSync(join(root, 'a.txt'), 'après\n')
    mkdirSync(join(root, 'e2e'))
    writeFileSync(join(root, 'e2e', 'nouveau.spec.ts'), 'nouveau\n')
    writeFileSync(join(root, 'secret.env'), 'ignoré\n')
    const played = workingCommit(root)
    assert.notEqual(played, head)
    assert.equal(git('show', `${played}:a.txt`), 'après')
    assert.equal(git('show', `${played}:e2e/nouveau.spec.ts`), 'nouveau')
    assert.notEqual(
      spawnSync('git', ['-C', root, 'cat-file', '-e', `${played}:secret.env`]).status,
      0,
    )
    assert.equal(git('rev-parse', `${played}^`), head)
    // Nothing of the folder moved: same HEAD and branch, nothing staged, the files as they were.
    assert.equal(git('rev-parse', 'HEAD'), head)
    assert.equal(git('symbolic-ref', '--short', 'HEAD'), 'main')
    assert.equal(git('diff', '--cached', '--name-only'), '')
    assert.equal(readFileSync(join(root, 'a.txt'), 'utf8'), 'après\n')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

void test('the rehearsal asks the gate by its groups, as the other modes do (tests/run.mjs)', () => {
  // Friction of the 307 (30 December 2026): asked by its name alone, a browser rehearsal was not
  // weighed as a browser suite and ran beside the simulator.
  assert.deepEqual(lockRequest(parseArgs(['--group=browser', 'tests/e2e/a.spec.ts'])), {
    name: 'pnpm test --comme-ci browser (répétition Linux)',
    groups: ['browser'],
  })
  assert.deepEqual(lockRequest(parseArgs([])).groups, PULL_REQUEST_GROUPS)
})
