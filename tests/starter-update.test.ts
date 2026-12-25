// Starter only (perSite in starter.json): scripts/starter-update.mjs on a fake starter and a fake
// site, both temporary git repositories built here.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { after, test } from 'node:test'
import { present } from './support/present'

const TOOL = resolve('scripts/starter-update.mjs')
const temporary: string[] = []
after(() => {
  for (const dir of temporary) rmSync(dir, { recursive: true, force: true })
})

type Files = Record<string, string | Buffer | null>

function repository() {
  const dir = mkdtempSync(join(tmpdir(), 'starter-update-'))
  temporary.push(dir)
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim()
  git('init', '-q', '-b', 'main')
  git('config', 'user.email', 'tests@starter-update.localhost')
  git('config', 'user.name', 'Test')
  const write = (files: Files) => {
    for (const [path, content] of Object.entries(files)) {
      const file = join(dir, path)
      if (content === null) rmSync(file, { force: true })
      else {
        mkdirSync(dirname(file), { recursive: true })
        writeFileSync(file, content)
      }
    }
  }
  const commit = (files: Files, message = 'change') => {
    write(files)
    git('add', '-A')
    git('commit', '-q', '--allow-empty', '-m', message)
    return git('rev-parse', 'HEAD')
  }
  const read = (path: string) =>
    existsSync(join(dir, path)) ? readFileSync(join(dir, path), 'utf8') : null
  return { dir, git, write, commit, read }
}

const manifest = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    pieces: {
      deploy: { files: ['deploy/kit.py', 'scripts/starter-update.mjs'] },
      core: { requires: ['deploy'], files: ['src/**', 'tests/**'] },
      orders: {
        requires: ['core'],
        module: 'orders',
        files: ['src/modules/orders/**'],
        dependencies: ['stripe'],
      },
      ...extra,
    },
    perSite: ['site.config.json', 'package.json', 'src/payload-types.ts', 'src/site/**'],
  })

/** The steps' shared helpers, as a fake starter's target has them next to its real steps. */
const HELPERS = {
  'scripts/starter/step-helpers.mjs': readFileSync('scripts/starter/step-helpers.mjs', 'utf8'),
}

const lines = (...values: string[]) => values.map((value) => `${value}\n`).join('')
const SHARED = lines('one', 'two', 'three', 'four', 'five', 'six')

/** A fake starter at `base`, a site made from it (pieces deploy, core), then `target`. */
function setup(baseFiles: Files, targetFiles: Files, sitePieces = ['deploy', 'core']) {
  const starter = repository()
  const base = starter.commit({ 'starter.json': manifest(), ...baseFiles }, 'base')
  const site = repository()
  const copied: Files = {}
  for (const [path, content] of Object.entries(baseFiles))
    if (content !== null && path !== 'starter.json') copied[path] = content
  site.commit({
    ...copied,
    'package.json': JSON.stringify({ dependencies: { stripe: '1.0.0' } }),
    '.starter.json': JSON.stringify({
      repository: starter.dir,
      version: base,
      pieces: sitePieces,
      ignore: [],
    }),
  })
  const target = starter.commit(targetFiles, 'feat: the change under test')
  return { starter, site, base, target }
}

const run = (cwd: string, ...args: string[]) => {
  const reports = mkdtempSync(join(tmpdir(), 'starter-report-'))
  temporary.push(reports)
  // The tool reads the kit from SITE_STARTER_REPOSITORY before .starter.json: the machine's own
  // clone, set for starter:check and the pre-lot, must never reach the test's repositories (with it,
  // every update test went red, and was counted flaky, 15 December 2026).
  const { SITE_STARTER_REPOSITORY: _machineKit, ...env } = process.env
  const result = spawnSync(process.execPath, [TOOL, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...env, STARTER_UPDATE_REPORT_DIR: reports },
  })
  return { ...result, output: `${result.stdout}${result.stderr}`, reports }
}
const record = (site: { read(path: string): string | null }) =>
  JSON.parse(site.read('.starter.json') ?? '{}') as { version: string; pieces: string[] }

void test('a clean update writes the starter’s new content and the new version', () => {
  const { site, target } = setup(
    { 'src/core/a.ts': SHARED },
    { 'src/core/a.ts': SHARED + 'seven\n' },
  )
  const result = run(site.dir, 'update')
  assert.equal(result.status, 0, result.output)
  assert.equal(site.read('src/core/a.ts'), SHARED + 'seven\n')
  assert.equal(record(site).version, target)
})

void test('a local change on other lines survives the update', () => {
  const { site } = setup(
    { 'src/core/a.ts': SHARED },
    {
      'src/core/a.ts': SHARED.replace('six', 'SIX'),
    },
  )
  site.commit({ 'src/core/a.ts': SHARED.replace('one', 'ONE') })
  assert.equal(run(site.dir, 'update').status, 0)
  assert.equal(site.read('src/core/a.ts'), SHARED.replace('one', 'ONE').replace('six', 'SIX'))
})

void test('the same lines changed on both sides: a conflict, listed, version unchanged', () => {
  const { site, base } = setup(
    { 'src/core/a.ts': SHARED },
    {
      'src/core/a.ts': SHARED.replace('three', 'starter'),
    },
  )
  site.commit({ 'src/core/a.ts': SHARED.replace('three', 'site') })
  const result = run(site.dir, 'update')
  assert.equal(result.status, 1, result.output)
  assert.match(site.read('src/core/a.ts') ?? '', /<<<<<<< site[\s\S]*=======[\s\S]*>>>>>>>/)
  assert.match(result.output, /src\/core\/a\.ts/)
  assert.equal(record(site).version, base)
})

void test('a file added by the starter is created; a missing shared file is added too', () => {
  const { site } = setup(
    { 'src/core/a.ts': SHARED, 'deploy/kit.py': 'kit\n' },
    {
      'src/core/new.ts': 'new\n',
    },
  )
  site.commit({ 'deploy/kit.py': null })
  assert.equal(run(site.dir, 'update').status, 0)
  assert.equal(site.read('src/core/new.ts'), 'new\n')
  assert.equal(site.read('deploy/kit.py'), 'kit\n')
})

void test('a file deleted by the starter goes when unchanged here, stays and is listed otherwise', () => {
  const { site } = setup(
    { 'src/core/a.ts': SHARED, 'src/core/b.ts': SHARED },
    {
      'src/core/a.ts': null,
      'src/core/b.ts': null,
    },
  )
  site.commit({ 'src/core/b.ts': SHARED + 'local\n' })
  const result = run(site.dir, 'update')
  assert.equal(result.status, 0, result.output)
  assert.equal(site.read('src/core/a.ts'), null)
  assert.equal(site.read('src/core/b.ts'), SHARED + 'local\n')
  assert.match(result.output, /src\/core\/b\.ts/)
})

void test('a file the starter hands over stays in the site, changed or not, and is listed', () => {
  const handedOver = JSON.stringify({
    ...JSON.parse(manifest()),
    handedOver: { 'src/core/ui/**': 'composants rendus au site' },
  })
  const { site, starter } = setup(
    { 'src/core/ui/button.tsx': SHARED, 'src/core/ui/card.tsx': SHARED, 'src/core/a.ts': SHARED },
    {
      'starter.json': handedOver,
      'src/core/ui/button.tsx': null,
      'src/core/ui/card.tsx': null,
      'src/core/a.ts': null,
    },
  )
  site.commit({ 'src/core/ui/card.tsx': SHARED + 'local\n' })
  const result = run(site.dir, 'update')
  assert.equal(result.status, 0, result.output)
  assert.equal(site.read('src/core/ui/button.tsx'), SHARED)
  assert.equal(site.read('src/core/ui/card.tsx'), SHARED + 'local\n')
  // A file the starter deleted without handing it over still goes.
  assert.equal(site.read('src/core/a.ts'), null)
  assert.match(
    result.output,
    /Cédés au site[^\n]*\n {2}- src\/core\/ui\/button\.tsx \(composants rendus au site\)/,
  )
  // Handed over, it is no longer a file of the kit: the alignment check does not ask for it.
  const checked = run(site.dir, 'check', '--repository', starter.dir)
  assert.equal(checked.status, 0, checked.output)
})

const step = (why: string, body: string) =>
  `export const why = ${JSON.stringify(why)}\nexport function run(site) {\n${body}\n}\n`

void test('an update plays the starter’s new migration steps, in order, once', () => {
  const { site, starter } = setup(
    {
      'src/core/a.ts': SHARED,
      'scripts/starter/steps/2026-12-01-ancienne.mjs': step(
        'déjà jouée',
        "site.write('old.txt', 'x')",
      ),
    },
    {
      'scripts/starter/steps/2026-12-24-deplacer.mjs': step(
        'le bouton passe au site',
        "site.move('src/core/ui/button.tsx', 'src/site/ui/Button.tsx')",
      ),
      'scripts/starter/steps/2026-12-25-reglage.mjs': step(
        'un réglage nouveau',
        "const c = JSON.parse(site.read('site.config.json')); c.app = { scheme: c.app?.scheme ?? 'demo' }; site.write('site.config.json', JSON.stringify(c))",
      ),
    },
  )
  site.commit({ 'src/core/ui/button.tsx': 'mine\n', 'site.config.json': '{"slug":"demo"}' })
  const result = run(site.dir, 'update')
  assert.equal(result.status, 0, result.output)
  assert.equal(site.read('src/core/ui/button.tsx'), null)
  assert.equal(site.read('src/site/ui/Button.tsx'), 'mine\n')
  assert.deepEqual(JSON.parse(site.read('site.config.json') ?? '{}'), {
    slug: 'demo',
    app: { scheme: 'demo' },
  })
  // A step the site's version already had is not played again.
  assert.equal(site.read('old.txt'), null)
  assert.match(
    result.output,
    /Étapes de migration du kit jouées :\n {2}- 2026-12-24-deplacer : le bouton passe au site \(déplacé src\/core\/ui\/button\.tsx → src\/site\/ui\/Button\.tsx\)\n {2}- 2026-12-25-reglage/,
  )
  // The next update has nothing left to play.
  site.git('add', '-A')
  site.git('commit', '-q', '-m', 'update')
  starter.commit({ 'src/core/a.ts': SHARED + 'x\n' })
  const again = run(site.dir, 'update')
  assert.equal(again.status, 0, again.output)
  assert.doesNotMatch(again.output, /Étapes de migration/)
})

void test('a failed migration step leaves the version unrecorded and says how to come back', () => {
  const { site, base } = setup(
    { 'src/core/a.ts': SHARED },
    {
      'src/core/a.ts': SHARED + 'x\n',
      'scripts/starter/steps/2026-12-24-casse.mjs': step(
        'casse',
        "throw new Error('réglage absent')",
      ),
    },
  )
  const result = run(site.dir, 'update')
  assert.equal(result.status, 2, result.output)
  assert.match(result.output, /Étape 2026-12-24-casse en échec : réglage absent/)
  assert.match(result.output, /git restore \. && git clean -fd/)
  assert.equal(record(site).version, base)
})

void test('with a conflict left, the steps wait for --continue', () => {
  const { site, target } = setup(
    { 'src/core/a.ts': SHARED },
    {
      'src/core/a.ts': SHARED.replace('one', 'ONE'),
      'scripts/starter/steps/2026-12-24-marque.mjs': step(
        'marque',
        "site.write('marked.txt', 'ok')",
      ),
    },
  )
  site.commit({ 'src/core/a.ts': SHARED.replace('one', 'uno') })
  const first = run(site.dir, 'update')
  assert.equal(first.status, 1, first.output)
  assert.equal(site.read('marked.txt'), null)
  assert.match(first.output, /à jouer à --continue :\n {2}- 2026-12-24-marque/)
  site.write({ 'src/core/a.ts': SHARED })
  const done = run(site.dir, 'update', '--continue')
  assert.equal(done.status, 0, done.output)
  assert.equal(site.read('marked.txt'), 'ok')
  assert.equal(record(site).version, target)
})

void test('an update names the starter’s releases it crosses, oldest first', () => {
  const { site, starter, base } = setup(
    { 'src/core/a.ts': SHARED },
    { 'src/core/a.ts': SHARED + 'x\n' },
  )
  starter.git('tag', 'kit-2026-12-23', base)
  starter.git('tag', 'kit-2026-12-30')
  starter.commit({ 'src/core/a.ts': SHARED + 'y\n' })
  starter.git('tag', 'kit-2027-01-06')
  starter.git('tag', 'autre-etiquette')
  const result = run(site.dir, 'update')
  assert.equal(result.status, 0, result.output)
  assert.match(
    result.output,
    /Releases du kit traversées \(une à la fois : --to <release>\) :\n {2}- kit-2026-12-30\n {2}- kit-2027-01-06\n/,
  )
  assert.doesNotMatch(result.output, /kit-2026-12-23|autre-etiquette/)
})

void test('effets, in the starter, gives each commit its pieces, the sites it touches and what to look at', () => {
  const starter = repository()
  const from = starter.commit({ 'starter.json': manifest(), 'src/core/a.ts': SHARED }, 'base')
  starter.commit({ 'src/modules/orders/x.ts': 'x\n', 'package.json': '{}' }, 'feat(orders): x | y')
  starter.commit({ 'deploy/kit.py': 'kit\n' }, 'fix(deploy): z')
  starter.commit({ 'src/site/home.ts': 'h\n' }, 'docs: le site d’exemple')
  const follower = (pieces: string[]) => {
    const site = repository()
    site.commit({
      '.starter.json': JSON.stringify({
        repository: 'NayanChauveau/site-starter',
        version: from,
        pieces,
      }),
    })
    return { ...site, name: basename(site.dir) }
  }
  const shop = follower(['deploy', 'core', 'orders'])
  const plain = follower(['deploy'])
  const result = run(starter.dir, 'effets', '--depuis', from, '--sites', `${shop.dir},${plain.dir}`)
  assert.equal(result.status, 0, result.output)
  assert.match(result.output, new RegExp(`: ${shop.name} 2, ${plain.name} 1\\.`))
  assert.match(
    result.output,
    new RegExp(`\\| feat\\(orders\\): x / y \\| orders \\| ${shop.name} \\| dépendances \\|`),
  )
  assert.match(
    result.output,
    new RegExp(`\\| fix\\(deploy\\): z \\| deploy \\| ${shop.name}, ${plain.name} \\|`),
  )
  assert.match(result.output, /\| docs: le site d’exemple \| \(fichiers du site\) \| — \|/)
  // In a site, effets refuses: it reads the starter's own history.
  assert.equal(run(shop.dir, 'effets').status, 2)
})

void test('K7a: each site keeps the handed-over components it imports, the others go with their tests', () => {
  const realStep = readFileSync('scripts/starter/steps/2026-12-24-ui-cedee-sans-usage.mjs', 'utf8')
  const realManifest = JSON.parse(readFileSync('starter.json', 'utf8')) as {
    handedOver: Record<string, string>
  }
  const components = ['card', 'checkbox', 'dialog', 'native-select', 'select'].map(
    (name) => `src/core/ui/${name}.tsx`,
  )
  const kitFiles = Object.fromEntries(
    [...components, 'tests/checkbox-select.ui.test.tsx', 'tests/dialog.ui.test.tsx'].map((path) => [
      path,
      `// ${path}\n`,
    ]),
  )
  kitFiles['tests/checkbox-select.ui.test.tsx'] =
    "import { Checkbox } from '../src/core/ui/checkbox'\nimport { Select } from '../src/core/ui/select'\n"
  kitFiles['tests/dialog.ui.test.tsx'] = "import { Dialog } from '../src/core/ui/dialog'\n"
  const handedOver = JSON.stringify({
    ...JSON.parse(manifest()),
    handedOver: realManifest.handedOver,
  })
  const removed = Object.fromEntries(Object.keys(kitFiles).map((path) => [path, null]))
  const updated = (siteFiles: Files) => {
    const { site } = setup(kitFiles, {
      'starter.json': handedOver,
      ...removed,
      'scripts/starter/steps/2026-12-24-ui-cedee-sans-usage.mjs': realStep,
    })
    site.commit(siteFiles)
    const result = run(site.dir, 'update')
    assert.equal(result.status, 0, result.output)
    return (path: string) => site.read(path) !== null
  }
  // A site that imports none of them: all go, and the two tests.
  const none = updated({})
  for (const path of Object.keys(kitFiles)) assert.ok(!none(path), path)
  // A site that keeps card, checkbox and select: dialog and its test go; the checkbox and select
  // test stays with its components.
  const keeps = updated({
    'src/modules/shop/ui/CheckoutForm.tsx':
      "import { Card } from '@/core/ui/card'\nimport { Checkbox } from '@/core/ui/checkbox'\nimport { Select } from \"@/core/ui/select\"\n",
  })
  for (const name of ['card', 'checkbox', 'select'])
    assert.ok(keeps(`src/core/ui/${name}.tsx`), name)
  assert.ok(!keeps('src/core/ui/dialog.tsx') && !keeps('src/core/ui/native-select.tsx'))
  assert.ok(keeps('tests/checkbox-select.ui.test.tsx') && !keeps('tests/dialog.ui.test.tsx'))
  // A site that keeps dialog and native-select, with the dialog's test.
  const other = updated({
    'src/modules/library/ui/NewItemDialog.tsx': "import { Dialog } from '@/core/ui/dialog'\n",
    'src/modules/library/ui/CatalogueView.tsx':
      "import { NativeSelect } from '@/core/ui/native-select'\n",
  })
  assert.ok(other('src/core/ui/dialog.tsx') && other('src/core/ui/native-select.tsx'))
  assert.ok(!other('src/core/ui/card.tsx') && !other('tests/checkbox-select.ui.test.tsx'))
  assert.ok(other('tests/dialog.ui.test.tsx'))
})

void test('K6b: the pages’ views move to the module’s site folder, every import of them follows', () => {
  const realStep = readFileSync(
    'scripts/starter/steps/2026-12-25-vues-des-pages-au-site.mjs',
    'utf8',
  )
  const realManifest = JSON.parse(readFileSync('starter.json', 'utf8')) as {
    handedOver: Record<string, string>
  }
  const signInPage =
    "import { SignInForm } from './SignInForm'\nimport { accountPage } from './page-shell'\nimport { accountMessages } from '../messages'\n"
  const { site } = setup(
    {
      'src/modules/accounts/ui/SignInPage.tsx': signInPage,
      'src/modules/accounts/ui/SignInForm.tsx':
        "import { useMagicLinkSignIn } from './use-magic-link-sign-in'\n",
      'src/modules/accounts/ui/page-shell.ts': 'export const accountPage = 1\n',
      'src/modules/accounts/api.ts': "export { CodeSignIn } from './ui/CodeSignIn'\n",
    },
    {
      'starter.json': JSON.stringify({
        ...JSON.parse(manifest()),
        handedOver: realManifest.handedOver,
      }),
      'src/modules/accounts/ui/SignInPage.tsx': null,
      'src/modules/accounts/ui/SignInForm.tsx': null,
      'src/modules/accounts/api.ts': "export { CodeSignIn } from './site/CodeSignIn'\n",
      ...HELPERS,
      'scripts/starter/steps/2026-12-25-vues-des-pages-au-site.mjs': realStep,
    },
  )
  site.commit({
    'src/site/route.tsx':
      "import SignInPage from '@/modules/accounts/ui/SignInPage'\nexport default SignInPage\n",
    'tests/accounts.ui.test.tsx':
      "import { SignInForm } from '../src/modules/accounts/ui/SignInForm.tsx'\n",
    'dead-code.json': '{ "src/modules/accounts/ui/SignInPage.tsx › default": 1 }\n',
  })
  const result = run(site.dir, 'update')
  assert.equal(result.status, 0, result.output)
  assert.equal(site.read('src/modules/accounts/ui/SignInPage.tsx'), null)
  assert.equal(
    site.read('src/modules/accounts/site/SignInPage.tsx'),
    "import { SignInForm } from './SignInForm'\nimport { accountPage } from '../ui/page-shell'\nimport { accountMessages } from '../messages'\n",
  )
  assert.equal(
    site.read('src/modules/accounts/site/SignInForm.tsx'),
    "import { useMagicLinkSignIn } from '../ui/use-magic-link-sign-in'\n",
  )
  assert.equal(
    site.read('src/site/route.tsx'),
    "import SignInPage from '@/modules/accounts/site/SignInPage'\nexport default SignInPage\n",
  )
  assert.equal(
    site.read('tests/accounts.ui.test.tsx'),
    "import { SignInForm } from '../src/modules/accounts/site/SignInForm.tsx'\n",
  )
  // A file named in a site's JSON list (the dead code's, a ratchet's) follows too.
  assert.equal(
    site.read('dead-code.json'),
    '{ "src/modules/accounts/site/SignInPage.tsx › default": 1 }\n',
  )
  // The logic stays the kit's, and a site's update of it still arrives.
  assert.equal(site.read('src/modules/accounts/ui/page-shell.ts'), 'export const accountPage = 1\n')
  assert.equal(
    site.read('src/modules/accounts/api.ts'),
    "export { CodeSignIn } from './site/CodeSignIn'\n",
  )
})

void test('K2e: an update runs with the target version’s own tool, once, on the same clone', () => {
  // The target's tool only tells how it was started.
  const told =
    "console.log('OUTIL CIBLE', process.argv.slice(2).join(' '), process.env.STARTER_UPDATE_TOOL, process.env.SITE_STARTER_REPOSITORY ? 'clone' : 'aucun')\n"
  const { site, target } = setup(
    { 'src/core/a.ts': SHARED },
    { 'src/core/a.ts': SHARED + 'x\n', 'scripts/starter-update.mjs': told },
  )
  const result = run(site.dir, 'update')
  assert.equal(result.status, 0, result.output)
  assert.match(result.output, /L’outil de mise à jour du starter a changé/)
  assert.ok(
    result.output.includes(`OUTIL CIBLE update --to ${target} ${target} clone`),
    result.output,
  )
  // The target's tool did the update, not this one: nothing written by this one.
  assert.equal(site.read('src/core/a.ts'), SHARED)
  // Started by the target's tool itself (STARTER_UPDATE_TOOL), this one does the update.
  const { SITE_STARTER_REPOSITORY: _machineKit, ...env } = process.env
  const again = spawnSync(process.execPath, [TOOL, 'update'], {
    cwd: site.dir,
    encoding: 'utf8',
    env: { ...env, STARTER_UPDATE_TOOL: target, STARTER_UPDATE_REPORT_DIR: site.dir },
  })
  assert.equal(again.status, 0, `${again.stdout}${again.stderr}`)
  assert.doesNotMatch(again.stdout, /OUTIL CIBLE/)
  assert.equal(site.read('src/core/a.ts'), SHARED + 'x\n')
})

void test('K2e: a site’s own starter.json gets the contract’s exception, right after packages/**', () => {
  const realStep = readFileSync('scripts/starter/steps/2026-12-25-exception-contrat.mjs', 'utf8')
  const own = (perSite: string[]) =>
    JSON.stringify({ pieces: {}, perSite }, null, 2).replace(/\n/g, '\n') + '\n'
  const { site } = setup(
    { 'src/core/a.ts': SHARED },
    { 'scripts/starter/steps/2026-12-25-exception-contrat.mjs': realStep },
  )
  site.commit({ 'starter.json': own(['mobile/**', 'packages/**', 'site.config.json']) })
  const result = run(site.dir, 'update')
  assert.equal(result.status, 0, result.output)
  assert.equal(
    site.read('starter.json'),
    own(['mobile/**', 'packages/**', '!packages/contract/**', 'site.config.json']),
  )
  // Already there, or no packages/**: left as it is.
  const step = {
    already: own(['packages/**', '!packages/contract/**']),
    none: own(['src/site/**']),
  }
  for (const text of Object.values(step)) {
    const { site: other } = setup(
      { 'src/core/a.ts': SHARED },
      { 'scripts/starter/steps/2026-12-25-exception-contrat.mjs': realStep },
    )
    other.commit({ 'starter.json': text })
    assert.equal(run(other.dir, 'update').status, 0)
    assert.equal(other.read('starter.json'), text)
  }
})

void test('K2f: the steps work without site.files (an older tool) and never rewrite the kit’s tools', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'starter-steps-'))
  temporary.push(dir)
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
  execFileSync('git', ['init', '-q'], { cwd: dir })
  write('src/modules/accounts/ui/SignInPage.tsx', "import { SignInForm } from './SignInForm'\n")
  write('src/site/route.tsx', "import P from '@/modules/accounts/ui/SignInPage'\n")
  write('scripts/tool.mjs', "// '@/modules/accounts/ui/SignInPage'\n")
  // A test's fixture that only names the file: maybe the kit's own test, left as it is.
  write(
    'tests/fixture.test.ts',
    "const moved = 'R097\\tsrc/modules/accounts/ui/AccountView.tsx\\tx'\n",
  )
  // The site API of the tool before K7a: no `files`.
  const site = {
    exists: (path: string) => existsSync(join(dir, path)),
    read: (path: string) =>
      existsSync(join(dir, path)) ? readFileSync(join(dir, path), 'utf8') : null,
    write,
    remove: (path: string) => {
      rmSync(join(dir, path))
    },
  }
  const step = (await import(
    resolve('scripts/starter/steps/2026-12-25-vues-des-pages-au-site.mjs')
  )) as { run: (site: object) => void }
  const cwd = process.cwd()
  process.chdir(dir)
  try {
    step.run(site)
  } finally {
    process.chdir(cwd)
  }
  assert.equal(site.read('src/modules/accounts/ui/SignInPage.tsx'), null)
  assert.equal(
    site.read('src/site/route.tsx'),
    "import P from '@/modules/accounts/site/SignInPage'\n",
  )
  assert.equal(site.read('scripts/tool.mjs'), "// '@/modules/accounts/ui/SignInPage'\n")
  assert.equal(
    site.read('tests/fixture.test.ts'),
    "const moved = 'R097\\tsrc/modules/accounts/ui/AccountView.tsx\\tx'\n",
  )
})

void test('K2h: a handed-over file the site never changed gets the starter’s new version, where it went', () => {
  const target = (extra: object) =>
    JSON.stringify({
      ...JSON.parse(manifest()),
      perSite: [...(JSON.parse(manifest()) as { perSite: string[] }).perSite, 'src/views/**'],
      handedOver: {
        'src/core/old/*.tsx': { reason: 'vue au site', to: 'src/views/Page.tsx' },
        ...extra,
      },
    })
  const { site } = setup(
    { 'src/core/old/Page.tsx': 'v1\n' },
    { 'starter.json': target({}), 'src/core/old/Page.tsx': null, 'src/views/Page.tsx': 'v2\n' },
  )
  const result = run(site.dir, 'update')
  assert.equal(result.status, 0, result.output)
  assert.equal(site.read('src/core/old/Page.tsx'), null)
  assert.equal(site.read('src/views/Page.tsx'), 'v2\n')
  assert.match(
    result.output,
    /src\/core\/old\/Page\.tsx → src\/views\/Page\.tsx \(vue au site ; version du starter reçue\)/,
  )
  // Changed here: the site keeps its own, at its place.
  const { site: changed } = setup(
    { 'src/core/old/Page.tsx': 'v1\n' },
    { 'starter.json': target({}), 'src/core/old/Page.tsx': null, 'src/views/Page.tsx': 'v2\n' },
  )
  changed.commit({ 'src/core/old/Page.tsx': 'mine\n' })
  assert.equal(run(changed.dir, 'update').status, 0)
  assert.equal(changed.read('src/core/old/Page.tsx'), 'mine\n')
  assert.equal(changed.read('src/views/Page.tsx'), null)
})

void test('K2h: a file that became the site’s gets the starter’s version if never changed here', () => {
  const becomesSite = JSON.stringify({
    ...JSON.parse(manifest()),
    perSite: [...(JSON.parse(manifest()) as { perSite: string[] }).perSite, 'src/core/route.tsx'],
  })
  const { site } = setup(
    { 'src/core/route.tsx': 'v1\n', 'src/core/mine.tsx': 'v1\n' },
    {
      'starter.json': JSON.stringify({
        ...JSON.parse(becomesSite),
        perSite: [
          ...(JSON.parse(becomesSite) as { perSite: string[] }).perSite,
          'src/core/mine.tsx',
        ],
      }),
      'src/core/route.tsx': 'v2\n',
      'src/core/mine.tsx': 'v2\n',
    },
  )
  site.commit({ 'src/core/mine.tsx': 'changed here\n' })
  const result = run(site.dir, 'update')
  assert.equal(result.status, 0, result.output)
  assert.equal(site.read('src/core/route.tsx'), 'v2\n')
  assert.equal(site.read('src/core/mine.tsx'), 'changed here\n')
  assert.match(result.output, /version du starter reçue :\n {2}- src\/core\/route\.tsx/)
  assert.match(result.output, /modifiés ici : gardés tels quels :\n {2}- src\/core\/mine\.tsx/)
})

void test('K2h: a site’s own starter.json follows the starter’s pieces, perSite and handedOver', () => {
  const base = JSON.parse(manifest()) as {
    pieces: Record<string, { files: string[] }>
    perSite: string[]
  }
  const next = {
    ...base,
    pieces: {
      ...base.pieces,
      orders: { ...base.pieces['orders'], files: ['src/modules/orders/**', 'tests/new.test.ts'] },
    },
    perSite: [...base.perSite.filter((glob) => glob !== 'src/payload-types.ts'), 'src/views/**'],
    handedOver: { 'src/core/old.tsx': 'au site' },
  }
  const { site } = setup({ 'src/core/a.ts': SHARED }, { 'starter.json': JSON.stringify(next) })
  // The site's own manifest: the starter's pieces at base, and its own module and pattern.
  const own = {
    pieces: {
      ...base.pieces,
      shop: { requires: ['orders'], module: 'shop', files: ['src/modules/shop/**'] },
    },
    perSite: [...base.perSite, 'design.json'],
  }
  site.commit({ 'starter.json': JSON.stringify(own, null, 2) + '\n' })
  const result = run(site.dir, 'update')
  assert.equal(result.status, 0, result.output)
  const synced = JSON.parse(site.read('starter.json') ?? '{}') as {
    pieces: Record<string, unknown>
    perSite: string[]
    handedOver: Record<string, string>
  }
  const piece = (name: string) => synced.pieces[name]
  assert.deepEqual(piece('orders'), next.pieces.orders)
  assert.deepEqual(piece('shop'), own.pieces.shop)
  assert.ok(synced.perSite.includes('src/views/**') && synced.perSite.includes('design.json'))
  assert.ok(!synced.perSite.includes('src/payload-types.ts'))
  assert.deepEqual(synced.handedOver, { 'src/core/old.tsx': 'au site' })
  assert.match(
    result.output,
    /Manifeste propre du site \(starter\.json\) suivi :\n {2}- brique orders/,
  )
})

void test('K6b-2: a slot’s default view goes to the site, as its own or kept aside for its tests', () => {
  const realStep = readFileSync('scripts/starter/steps/2026-12-26-emplacements-au-site.mjs', 'utf8')
  const realManifest = JSON.parse(readFileSync('starter.json', 'utf8')) as {
    handedOver: Record<string, string>
  }
  const frame = 'export interface AccountFrameProps {}\nexport function AccountFrame() {}\n'
  const updated = (siteFiles: Files) => {
    const { site } = setup(
      { 'src/core/slots/AccountFrame.tsx': frame },
      {
        'starter.json': JSON.stringify({
          ...JSON.parse(manifest()),
          handedOver: realManifest.handedOver,
        }),
        'src/core/slots/AccountFrame.tsx': null,
        'src/core/slots/AccountFrame.ts': 'export interface AccountFrameProps {}\n',
        ...HELPERS,
        'scripts/starter/steps/2026-12-26-emplacements-au-site.mjs': realStep,
      },
    )
    site.commit({
      'tests/accounts.ui.test.tsx':
        "import { AccountFrame, type AccountFrameProps } from '../src/core/slots/AccountFrame'\n",
      'src/modules/accounts/site/framed.tsx':
        "import type { AccountFrameProps } from '@/core/slots/AccountFrame'\n",
      ...siteFiles,
    })
    const result = run(site.dir, 'update')
    assert.equal(result.status, 0, result.output)
    return site
  }
  // A site without its own slot: the default becomes its own.
  const plain = updated({})
  assert.equal(plain.read('src/core/slots/AccountFrame.tsx'), null)
  assert.equal(plain.read('src/site/slots/AccountFrame.tsx'), frame)
  assert.equal(
    plain.read('src/core/slots/AccountFrame.ts'),
    'export interface AccountFrameProps {}\n',
  )
  assert.equal(
    plain.read('tests/accounts.ui.test.tsx'),
    "import { AccountFrame, type AccountFrameProps } from '../src/site/slots/AccountFrame'\n",
  )
  // An import of the contract's types only stays with the core.
  assert.equal(
    plain.read('src/modules/accounts/site/framed.tsx'),
    "import type { AccountFrameProps } from '@/core/slots/AccountFrame'\n",
  )
  // With the template's new default in the starter (K2h), a site that never changed the old one
  // receives the new one, and its test's import follows all the same.
  const slim = 'export function AccountFrame() {}\n'
  const { site: received } = setup(
    { 'src/core/slots/AccountFrame.tsx': frame },
    {
      'starter.json': JSON.stringify({
        ...JSON.parse(manifest()),
        handedOver: realManifest.handedOver,
      }),
      'src/core/slots/AccountFrame.tsx': null,
      'src/core/slots/AccountFrame.ts': 'export interface AccountFrameProps {}\n',
      'src/site/slots/AccountFrame.tsx': slim,
      ...HELPERS,
      'scripts/starter/steps/2026-12-26-emplacements-au-site.mjs': realStep,
    },
  )
  received.commit({
    'tests/accounts.ui.test.tsx':
      "import { AccountFrame, type AccountFrameProps } from '../src/core/slots/AccountFrame'\n",
  })
  const done = run(received.dir, 'update')
  assert.equal(done.status, 0, done.output)
  assert.equal(received.read('src/core/slots/AccountFrame.tsx'), null)
  assert.equal(received.read('src/site/slots/AccountFrame.tsx'), slim)
  assert.equal(
    received.read('tests/accounts.ui.test.tsx'),
    "import { AccountFrame, type AccountFrameProps } from '../src/site/slots/AccountFrame'\n",
  )
  // A site with its own slot: the old default is kept aside, for its tests only.
  const own = updated({ 'src/site/slots/AccountFrame.tsx': 'export function AccountFrame() {}\n' })
  assert.equal(own.read('src/site/slots/AccountFrame.tsx'), 'export function AccountFrame() {}\n')
  assert.equal(own.read('src/site/slots/defaults/AccountFrame.tsx'), frame)
  assert.equal(
    own.read('tests/accounts.ui.test.tsx'),
    "import { AccountFrame, type AccountFrameProps } from '../src/site/slots/defaults/AccountFrame'\n",
  )
  // A site with its own slot and nothing that imports the old default: the default goes.
  const { site: unused } = setup(
    { 'src/core/slots/AccountFrame.tsx': frame },
    {
      'starter.json': JSON.stringify({
        ...JSON.parse(manifest()),
        handedOver: realManifest.handedOver,
      }),
      'src/core/slots/AccountFrame.tsx': null,
      'src/core/slots/AccountFrame.ts': 'export interface AccountFrameProps {}\n',
      ...HELPERS,
      'scripts/starter/steps/2026-12-26-emplacements-au-site.mjs': realStep,
    },
  )
  unused.commit({ 'src/site/slots/AccountFrame.tsx': 'export function AccountFrame() {}\n' })
  assert.equal(run(unused.dir, 'update').status, 0)
  assert.equal(unused.read('src/site/slots/defaults/AccountFrame.tsx'), null)
  assert.equal(
    unused.read('src/site/slots/AccountFrame.tsx'),
    'export function AccountFrame() {}\n',
  )
})

void test('the steps rewrite real imports only, never a string, a comment or a template', async () => {
  const { importsOf, rewriteImports } = (await import(
    resolve('scripts/starter/step-helpers.mjs')
  )) as {
    importsOf: (text: string) => { specifier: string; statement: string }[]
    rewriteImports: (text: string, rewrite: (specifier: string) => string) => string
  }
  const text = [
    "import { Button, type Props } from '@/core/ui/button'",
    "import './styles.css'",
    'export * from "../x"',
    'const fixture = "import { Button } from \'@/core/ui/button\'"',
    "// import a from '@/core/ui/button'",
    "/* from '@/core/ui/button' */",
    "const t = `from '${await import('./dyn')}' and ${ { a: 1 }.a }`",
    "const re = /['\"]from '@\\/core/g",
    'const half = a / 2 / b',
    "const old = require('./req')",
    "const letters = Array.from('abc')",
    "const view = <p>L'œuvre</p>",
    "const late = import('@/core/ui/button')",
    '',
  ].join('\n')
  assert.deepEqual(
    importsOf(text).map(({ specifier, statement }) => [specifier, statement]),
    [
      ['@/core/ui/button', 'import { Button, type Props } from'],
      ['./styles.css', 'import'],
      ['../x', 'export * from'],
      ['./dyn', 'import('],
      ['./req', 'require('],
      ['@/core/ui/button', 'import('],
    ],
  )
  const rewritten = rewriteImports(text, (specifier) =>
    specifier === '@/core/ui/button' ? '@/site/ui/primitives/button' : specifier,
  )
  assert.equal(
    rewritten,
    text
      .replace(
        "from '@/core/ui/button'\nimport './",
        "from '@/site/ui/primitives/button'\nimport './",
      )
      .replace("import('@/core/ui/button')", "import('@/site/ui/primitives/button')"),
  )
})

void test('K6c-1: the primitives go to src/site/ui/primitives, imports follow, an unused one goes', () => {
  const realStep = readFileSync('scripts/starter/steps/2026-12-27-primitives-au-site.mjs', 'utf8')
  const button = "import { cn } from '@/core/ui/utils'\nexport const Button = cn\n"
  const { site } = setup(
    {
      'src/core/ui/button.tsx': button,
      'src/core/ui/utils.ts': 'export const cn = 1\n',
      'src/core/ui/combobox.tsx': 'export const Combobox = 1\n',
    },
    {
      'starter.json': JSON.stringify({
        ...JSON.parse(manifest()),
        handedOver: {
          'src/core/ui/**': 'composants cédés au site',
          'src/core/ui/button.tsx': { reason: 'au site', to: 'src/site/ui/primitives/button.tsx' },
        },
      }),
      'src/core/ui/button.tsx': null,
      'src/core/ui/utils.ts': null,
      'src/core/ui/combobox.tsx': null,
      ...HELPERS,
      'scripts/starter/steps/2026-12-27-primitives-au-site.mjs': realStep,
    },
  )
  // A test whose fixture writes the import in a string: not an import, left as it is.
  const fixture = 'const page = "import { Button } from \'@/core/ui/button\'"\n'
  site.commit({
    'src/site/Page.tsx': "import { Button } from '@/core/ui/button'\n",
    'src/site/page.test.ts': fixture,
    // The site's own manifest: the update syncs its handedOver, whose keys keep the old places.
    'starter.json': JSON.stringify({ ...JSON.parse(manifest()) }, null, 2) + '\n',
  })
  const result = run(site.dir, 'update')
  assert.equal(result.status, 0, result.output)
  assert.equal(site.read('src/core/ui/button.tsx'), null)
  assert.equal(
    site.read('src/site/ui/primitives/button.tsx'),
    // The site's design system by its own alias (@ds), as the architecture asks of a module.
    "import { cn } from '@ds/primitives/utils'\nexport const Button = cn\n",
  )
  assert.equal(site.read('src/site/ui/primitives/utils.ts'), 'export const cn = 1\n')
  assert.equal(site.read('src/site/Page.tsx'), "import { Button } from '@ds/primitives/button'\n")
  assert.equal(site.read('src/site/page.test.ts'), fixture)
  const own = JSON.parse(site.read('starter.json') ?? '{}') as { handedOver: object }
  assert.deepEqual(Object.keys(own.handedOver), ['src/core/ui/**', 'src/core/ui/button.tsx'])
  // Nothing of the site imports the combobox: it goes, not kept as dead code.
  assert.equal(site.read('src/site/ui/primitives/combobox.tsx'), null)
  assert.equal(site.read('src/core/ui/combobox.tsx'), null)
})

void test('K4c: the error filter becomes a kit package, the site’s imports of it follow', () => {
  const realStep = readFileSync(
    'scripts/starter/steps/2026-12-28-filtre-des-erreurs-en-paquet.mjs',
    'utf8',
  )
  const filter = 'export const MASK = 1\n'
  const { site } = setup(
    { 'src/core/errors/scrub.ts': filter },
    {
      'starter.json': manifest({
        core: { requires: ['deploy'], files: ['src/**', 'tests/**', 'packages/errors/**'] },
      }),
      'src/core/errors/scrub.ts': null,
      'packages/errors/src/scrub.ts': filter,
      ...HELPERS,
      'scripts/starter/steps/2026-12-28-filtre-des-erreurs-en-paquet.mjs': realStep,
    },
  )
  site.commit({
    'src/site/log.ts':
      "import { MASK } from '@/core/errors/scrub'\nimport { x } from '@/core/errors/sink'\n",
    'packages/shared/src/index.ts': "export { MASK } from '../../../src/core/errors/scrub.ts'\n",
    'e2e/log.spec.ts': "import { MASK } from '../src/core/errors/scrub'\n",
    // A test's fixture that writes the import in a string: left as it is.
    'e2e/fixture.spec.ts': 'const fixture = "import { MASK } from \'@/core/errors/scrub\'"\n',
  })
  const result = run(site.dir, 'update')
  assert.equal(result.status, 0, result.output)
  assert.equal(site.read('src/core/errors/scrub.ts'), null)
  assert.equal(site.read('packages/errors/src/scrub.ts'), filter)
  assert.equal(
    site.read('src/site/log.ts'),
    "import { MASK } from '@packages/errors/src/scrub.ts'\nimport { x } from '@/core/errors/sink'\n",
  )
  assert.equal(
    site.read('packages/shared/src/index.ts'),
    "export { MASK } from '../../errors/src/scrub.ts'\n",
  )
  assert.equal(
    site.read('e2e/fixture.spec.ts'),
    'const fixture = "import { MASK } from \'@/core/errors/scrub\'"\n',
  )
  assert.equal(
    site.read('e2e/log.spec.ts'),
    "import { MASK } from '../packages/errors/src/scrub.ts'\n",
  )
})

void test('K4d: the pseudo-language becomes a kit package, the site’s imports of it follow', () => {
  const realStep = readFileSync(
    'scripts/starter/steps/2026-12-29-pseudo-langue-en-paquet.mjs',
    'utf8',
  )
  const pseudo = 'export const pseudoText = (text: string) => text\n'
  const { site } = setup(
    { 'src/core/i18n/pseudo.ts': pseudo },
    {
      'starter.json': manifest({
        core: { requires: ['deploy'], files: ['src/**', 'tests/**', 'packages/i18n/**'] },
      }),
      'src/core/i18n/pseudo.ts': null,
      'packages/i18n/src/pseudo.ts': pseudo,
      ...HELPERS,
      'scripts/starter/steps/2026-12-29-pseudo-langue-en-paquet.mjs': realStep,
    },
  )
  site.commit({
    'src/site/journey.ts': "import { pseudoText } from '@/core/i18n/pseudo'\n",
    'packages/shared/src/index.ts':
      "export { pseudoText } from '../../../src/core/i18n/pseudo.ts'\n",
  })
  const result = run(site.dir, 'update')
  assert.equal(result.status, 0, result.output)
  assert.equal(site.read('src/core/i18n/pseudo.ts'), null)
  assert.equal(
    site.read('src/site/journey.ts'),
    "import { pseudoText } from '@packages/i18n/src/pseudo.ts'\n",
  )
  assert.equal(
    site.read('packages/shared/src/index.ts'),
    "export { pseudoText } from '../../i18n/src/pseudo.ts'\n",
  )
})

void test('per-site and ignored files are never touched', () => {
  const { site } = setup(
    { 'src/core/a.ts': SHARED, 'src/site/page.ts': 'site\n', 'src/core/own.ts': 'mine\n' },
    {
      'src/core/a.ts': SHARED + 'x\n',
      'src/site/page.ts': 'starter\n',
      'src/core/own.ts': 'theirs\n',
    },
  )
  const current = record(site)
  site.commit({ '.starter.json': JSON.stringify({ ...current, ignore: ['src/core/own.ts'] }) })
  assert.equal(run(site.dir, 'update').status, 0)
  assert.equal(site.read('src/site/page.ts'), 'site\n')
  assert.equal(site.read('src/core/own.ts'), 'mine\n')
  assert.equal(site.read('src/payload-types.ts'), null)
})

void test('a piece the site does not have is untouched and listed as available', () => {
  const { site } = setup(
    { 'src/core/a.ts': SHARED },
    {
      'src/modules/orders/x.ts': 'orders\n',
      'starter.json': manifest({
        accounts: { requires: ['core'], module: 'accounts', files: ['src/modules/accounts/**'] },
      }),
      'src/modules/accounts/y.ts': 'accounts\n',
    },
  )
  const result = run(site.dir, 'update')
  assert.equal(result.status, 0, result.output)
  assert.equal(site.read('src/modules/orders/x.ts'), null)
  assert.equal(site.read('src/modules/accounts/y.ts'), null)
  assert.match(result.output, /orders/)
  assert.match(result.output, /accounts.*nouveau/)
})

void test('the manifest is read at the target version', () => {
  const { site } = setup(
    { 'src/core/moved.ts': 'v1\n' },
    {
      'src/core/moved.ts': 'v2\n',
      'starter.json': manifest({
        orders: {
          requires: ['core'],
          module: 'orders',
          files: ['src/modules/orders/**', 'src/core/moved.ts'],
        },
      }),
    },
  )
  assert.equal(run(site.dir, 'update').status, 0)
  assert.equal(site.read('src/core/moved.ts'), 'v1\n')
})

void test('a dirty working tree is refused, nothing written', () => {
  const { site, base } = setup({ 'src/core/a.ts': SHARED }, { 'src/core/a.ts': 'new\n' })
  site.write({ 'notes.txt': 'work in progress\n' })
  const result = run(site.dir, 'update')
  assert.equal(result.status, 2, result.output)
  assert.equal(site.read('src/core/a.ts'), SHARED)
  assert.equal(record(site).version, base)
})

void test('a second update in a row changes nothing', () => {
  const { site } = setup({ 'src/core/a.ts': SHARED }, { 'src/core/a.ts': SHARED + 'x\n' })
  assert.equal(run(site.dir, 'update').status, 0)
  site.git('add', '-A')
  site.git('commit', '-q', '-m', 'update')
  const again = run(site.dir, 'update')
  assert.equal(again.status, 0, again.output)
  assert.equal(site.git('status', '--porcelain'), '')
})

void test('paths with parentheses and brackets are read and written exactly', () => {
  const path = 'src/app/(frontend)/[locale]/layout.tsx'
  const { site } = setup({ [path]: SHARED }, { [path]: SHARED + 'x\n' })
  assert.equal(run(site.dir, 'update').status, 0)
  assert.equal(site.read(path), SHARED + 'x\n')
})

void test('a binary file is copied when unchanged here, a conflict when both changed', () => {
  const png = (byte: number) => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, byte])
  const { site } = setup(
    { 'src/core/a.png': png(1), 'src/core/b.png': png(1) },
    { 'src/core/a.png': png(2), 'src/core/b.png': png(2) },
  )
  site.commit({ 'src/core/b.png': png(3) })
  const result = run(site.dir, 'update')
  assert.equal(result.status, 1, result.output)
  assert.deepEqual(readFileSync(join(site.dir, 'src/core/a.png')), png(2))
  assert.deepEqual(readFileSync(join(site.dir, 'src/core/b.png')), png(3))
  assert.match(result.output, /src\/core\/b\.png/)
})

void test('a changed collection warns about the migration; dependency versions are compared', () => {
  const { starter, site } = setup(
    { 'src/core/a.ts': SHARED },
    {
      'src/core/collections/things.ts': "import type { CollectionConfig } from 'payload'\n",
      // Outside src/: naming the type is not a collection (the update tool itself does).
      'tests/tool.test.ts': '// mentions CollectionConfig in a comment\n',
    },
  )
  starter.commit({ 'package.json': JSON.stringify({ dependencies: { stripe: '2.0.0' } }) })
  const current = record(site)
  site.commit({
    '.starter.json': JSON.stringify({ ...current, pieces: ['deploy', 'core', 'orders'] }),
  })
  const result = run(site.dir, 'update')
  assert.equal(result.status, 0, result.output)
  assert.match(result.output, /migrate:create/)
  assert.match(result.output, /stripe.*1\.0\.0.*2\.0\.0/)
  const warning = result.output.slice(result.output.indexOf('Le schéma'))
  assert.match(warning, /src\/core\/collections\/things\.ts/)
  assert.doesNotMatch(warning, /tests\/tool\.test\.ts/)
})

/** A starter that declares radix-ui at `base` and drops it at the next commit, and its site. */
function droppedRadix(siteFiles: Files, siteRadix = '^1.8.1') {
  const starterPackage = (withRadix: boolean) =>
    JSON.stringify({
      dependencies: { react: '19.2.8', ...(withRadix ? { 'radix-ui': '^1.8.1' } : {}) },
    })
  const { starter, site } = setup({ 'package.json': starterPackage(true) }, {})
  site.commit({
    'package.json': `${JSON.stringify(
      { name: 'site', dependencies: { 'radix-ui': siteRadix, react: '19.2.8', stripe: '1.0.0' } },
      null,
      2,
    )}\n`,
    ...siteFiles,
  })
  starter.commit({ 'package.json': starterPackage(false) }, 'feat: shadcn sur Base UI seulement')
  return site
}

void test('a dependency the starter dropped leaves the site’s package.json when nothing imports it', () => {
  const site = droppedRadix({ 'src/site/page.tsx': "import { Button } from '@/core/ui/button'\n" })
  const result = run(site.dir, 'update')
  assert.equal(result.status, 0, result.output)
  assert.equal(
    site.read('package.json'),
    `${JSON.stringify({ name: 'site', dependencies: { react: '19.2.8', stripe: '1.0.0' } }, null, 2)}\n`,
  )
  assert.match(result.output, /retirées de package\.json \(lancer pnpm install\) :\n {2}- radix-ui/)
  assert.doesNotMatch(result.output, /Rien à changer/)
})

void test('a dependency the starter dropped stays while the site imports it, or changed its version', () => {
  const used = droppedRadix({
    'src/site/menu.tsx': "import { DropdownMenu } from 'radix-ui/dropdown-menu'\n",
  })
  const kept = run(used.dir, 'update')
  assert.equal(kept.status, 0, kept.output)
  assert.match(used.read('package.json') ?? '', /"radix-ui"/)
  assert.match(
    kept.output,
    /gardées ici :\n {2}- radix-ui \(encore importé par src\/site\/menu\.tsx\)/,
  )

  const pinned = droppedRadix({}, '2.0.0')
  const changed = run(pinned.dir, 'update')
  assert.equal(changed.status, 0, changed.output)
  assert.match(pinned.read('package.json') ?? '', /"radix-ui": "2\.0\.0"/)
  assert.match(changed.output, /radix-ui \(version changée ici\)/)
})

// Relevé par la 77 (6 décembre 2026) : starter:update retirait une dépendance que le kit retire,
// mais n'ajoutait jamais celle que le kit ajoute ; chaque site devait le faire à la main.
/** A starter that adds a dependency at `target`, with a file of `core` that imports it. */
function addedDependency(section: 'dependencies' | 'devDependencies', imported = true) {
  const starterPackage = (added: boolean) =>
    JSON.stringify({
      dependencies: { react: '19.2.8' },
      ...(added
        ? {
            [section]: {
              ...(section === 'dependencies' ? { react: '19.2.8' } : {}),
              'nouvelle-lib': '^2.0.0',
            },
          }
        : {}),
    })
  const { starter, site } = setup({ 'package.json': starterPackage(false) }, {})
  site.commit({
    'package.json': `${JSON.stringify({ name: 'site', dependencies: { react: '19.2.8', stripe: '1.0.0' } }, null, 2)}\n`,
  })
  starter.commit(
    {
      'package.json': starterPackage(true),
      ...(imported
        ? { 'src/core/nouveau.ts': "import { x } from 'nouvelle-lib'\nexport const y = x\n" }
        : {}),
    },
    'feat: une nouvelle dépendance',
  )
  return site
}

void test('a dependency the starter added joins the site’s package.json, at its version and in its section', () => {
  const site = addedDependency('dependencies')
  const result = run(site.dir, 'update')
  assert.equal(result.status, 0, result.output)
  assert.equal(
    site.read('package.json'),
    `${JSON.stringify(
      {
        name: 'site',
        dependencies: { 'nouvelle-lib': '^2.0.0', react: '19.2.8', stripe: '1.0.0' },
      },
      null,
      2,
    )}\n`,
  )
  assert.match(
    result.output,
    /ajoutées à package\.json \(lancer pnpm install\) :\n {2}- nouvelle-lib@\^2\.0\.0/,
  )

  const dev = addedDependency('devDependencies')
  assert.equal(run(dev.dir, 'update').status, 0)
  const parsed = JSON.parse(dev.read('package.json') ?? '{}') as Record<
    string,
    Record<string, string>
  >
  assert.deepEqual(parsed['devDependencies'], { 'nouvelle-lib': '^2.0.0' })
  assert.equal(parsed['dependencies']?.['nouvelle-lib'], undefined)
})

void test('a dependency the starter added that no file of the site imports is reported, not added', () => {
  const site = addedDependency('dependencies', false)
  const result = run(site.dir, 'update')
  assert.equal(result.status, 0, result.output)
  assert.doesNotMatch(site.read('package.json') ?? '', /nouvelle-lib/)
  assert.match(result.output, /ajoutées par le starter, inutilisées ici :\n {2}- nouvelle-lib/)
})

void test('the pull request description lists the starter’s commits', () => {
  const { site } = setup({ 'src/core/a.ts': SHARED }, { 'src/core/a.ts': SHARED + 'x\n' })
  const result = run(site.dir, 'update')
  const report = /(\S+starter-update-\S+\.md)/.exec(result.output)?.[1]
  assert.ok(report && existsSync(report), result.output)
  assert.match(readFileSync(report, 'utf8'), /feat: the change under test/)
})

void test('add installs a piece and the pieces it requires, at the site’s version', () => {
  const starter = repository()
  const version = starter.commit({
    'starter.json': manifest({
      'payments-stripe': {
        requires: ['orders'],
        module: 'payments-stripe',
        files: ['src/modules/payments-stripe/**'],
      },
    }),
    'src/core/a.ts': SHARED,
    'src/modules/orders/module.ts': 'orders\n',
    'src/modules/payments-stripe/module.ts': 'stripe\n',
    'package.json': JSON.stringify({ dependencies: { stripe: '2.0.0' } }),
  })
  const site = repository()
  site.commit({
    'src/core/a.ts': SHARED,
    '.starter.json': JSON.stringify({
      repository: starter.dir,
      version,
      pieces: ['deploy', 'core'],
      ignore: [],
    }),
  })
  const result = run(site.dir, 'add', 'payments-stripe')
  assert.equal(result.status, 0, result.output)
  assert.equal(site.read('src/modules/orders/module.ts'), 'orders\n')
  assert.equal(site.read('src/modules/payments-stripe/module.ts'), 'stripe\n')
  assert.deepEqual(record(site).pieces, ['deploy', 'core', 'orders', 'payments-stripe'])
  assert.match(result.output, /src\/modules\/index\.ts/)
  assert.match(result.output, /pnpm add stripe@2\.0\.0/)
  assert.match(result.output, /migrate:create/)
})

void test('add names the deploy secrets the new module needs', () => {
  const starter = repository()
  const version = starter.commit({
    'starter.json': manifest({
      accounts: {
        requires: ['core'],
        module: 'accounts',
        files: ['src/modules/accounts/**'],
        secrets: ['BETTER_AUTH_SECRET'],
      },
    }),
    'src/core/a.ts': SHARED,
    'src/modules/accounts/module.ts': 'accounts\n',
  })
  const site = repository()
  site.commit({
    'src/core/a.ts': SHARED,
    '.starter.json': JSON.stringify({
      repository: starter.dir,
      version,
      pieces: ['deploy', 'core'],
      ignore: [],
    }),
  })
  const result = run(site.dir, 'add', 'accounts')
  assert.equal(result.status, 0, result.output)
  const step = present(
    result.output.split('\n').find((line) => line.includes('BETTER_AUTH_SECRET')),
  )
  for (const where of [
    'deploy.requiredSecrets',
    'github.secrets',
    'workflow-secrets.mjs --ecrire',
    '.github/workflows/deploy.yml',
    'docker-compose.prod.yml',
    'github-secrets.sh',
  ])
    assert.ok(step.includes(where), where)
  // A piece without secrets prints no such step.
  site.git('add', '-A')
  site.git('commit', '-q', '-m', 'accounts')
  const orders = run(site.dir, 'add', 'orders')
  assert.equal(orders.status, 0, orders.output)
  assert.doesNotMatch(orders.output, /requiredSecrets/)
})

void test('add copies the hand-written migrations of the module and registers them', () => {
  const index = (names: string[]) =>
    [
      ...names.map((name) => `import * as migration_${name} from './${name}'`),
      '',
      'export const migrations = [',
      ...names.map(
        (name) =>
          `  {\n    up: migration_${name}.up,\n    down: migration_${name}.down,\n    name: '${name}',\n  },`,
      ),
      ']',
      '',
    ].join('\n')
  const starter = repository()
  const version = starter.commit({
    'starter.json': JSON.stringify({
      pieces: {
        deploy: { files: ['deploy/kit.py', 'scripts/starter-update.mjs'] },
        core: { requires: ['deploy'], files: ['src/**', 'tests/**'] },
        accounts: {
          requires: ['core'],
          module: 'accounts',
          files: ['src/modules/accounts/**'],
          migrations: [
            '20261125_150000_accounts_auth_schema',
            '20261125_151000_accounts_customers',
          ],
        },
      },
      perSite: ['site.config.json', 'package.json', 'src/migrations/**'],
    }),
    'src/core/a.ts': SHARED,
    'src/modules/accounts/module.ts': 'accounts\n',
    // Written by hand (no Payload snapshot): copied. Generated by Payload (snapshot): regenerated.
    'src/migrations/20261125_150000_accounts_auth_schema.ts': 'auth schema\n',
    'src/migrations/20261125_151000_accounts_customers.ts': 'customers\n',
    'src/migrations/20261125_151000_accounts_customers.json': '{}\n',
    'src/migrations/index.ts': index(['20261119_130809_initial']),
  })
  const site = repository()
  site.commit({
    'src/core/a.ts': SHARED,
    'src/migrations/20261201_090000_site.ts': 'site\n',
    'src/migrations/index.ts': index(['20261201_090000_site']),
    '.starter.json': JSON.stringify({
      repository: starter.dir,
      version,
      pieces: ['deploy', 'core'],
      ignore: [],
    }),
  })
  const result = run(site.dir, 'add', 'accounts')
  assert.equal(result.status, 0, result.output)
  assert.equal(site.read('src/migrations/20261125_150000_accounts_auth_schema.ts'), 'auth schema\n')
  assert.equal(site.read('src/migrations/20261125_151000_accounts_customers.ts'), null)
  assert.equal(
    site.read('src/migrations/index.ts'),
    index(['20261201_090000_site', '20261125_150000_accounts_auth_schema']),
  )
  assert.match(result.output, /20261125_150000_accounts_auth_schema/)
  assert.match(result.output, /migrate:create/)
})

void test('add is refused when the site is behind the starter', () => {
  const { site } = setup({ 'src/core/a.ts': SHARED }, { 'src/modules/orders/x.ts': 'x\n' })
  const result = run(site.dir, 'add', 'orders')
  assert.equal(result.status, 2, result.output)
  assert.match(result.output, /starter:update/)
  assert.equal(site.read('src/modules/orders/x.ts'), null)
})

void test('add with an existing different file: a conflict, listed', () => {
  const starter = repository()
  const version = starter.commit({
    'starter.json': manifest(),
    'src/modules/orders/x.ts': 'starter\n',
  })
  const site = repository()
  site.commit({
    'src/modules/orders/x.ts': 'site\n',
    '.starter.json': JSON.stringify({
      repository: starter.dir,
      version,
      pieces: ['deploy', 'core'],
      ignore: [],
    }),
  })
  const result = run(site.dir, 'add', 'orders')
  assert.equal(result.status, 1, result.output)
  assert.match(site.read('src/modules/orders/x.ts') ?? '', /<<<<<<< site/)
})

void test('adopt writes only .starter.json, and refuses when one exists', () => {
  const starter = repository()
  const version = starter.commit({ 'starter.json': manifest(), 'deploy/kit.py': 'kit\n' })
  const site = repository()
  site.commit({ 'README.md': 'site\n' })
  const result = run(site.dir, 'adopt', version, 'deploy', '--repository', starter.dir)
  assert.equal(result.status, 0, result.output)
  assert.deepEqual(record(site), {
    repository: starter.dir,
    version,
    pieces: ['deploy'],
    ignore: [],
  })
  assert.equal(site.git('status', '--porcelain'), '?? .starter.json')
  assert.equal(run(site.dir, 'adopt', version, 'deploy', '--repository', starter.dir).status, 2)
})

void test('adopt then update works without a commit in between (.starter.json is the tool’s own)', () => {
  const starter = repository()
  const version = starter.commit({ 'starter.json': manifest(), 'deploy/kit.py': 'kit\n' })
  const site = repository()
  site.commit({ 'README.md': 'site\n' })
  assert.equal(run(site.dir, 'adopt', version, 'deploy', '--repository', starter.dir).status, 0)
  const result = run(site.dir, 'update')
  assert.equal(result.status, 0, result.output)
  assert.equal(site.read('deploy/kit.py'), 'kit\n')
})

void test('a conflicted update is finished with --continue once no marker remains', () => {
  const { site, base, target } = setup(
    { 'src/core/a.ts': SHARED },
    {
      'src/core/a.ts': SHARED.replace('three', 'starter'),
    },
  )
  site.commit({ 'src/core/a.ts': SHARED.replace('three', 'site') })
  assert.equal(run(site.dir, 'update').status, 1)
  assert.equal((record(site) as { pending?: string }).pending, target)
  const early = run(site.dir, 'update', '--continue')
  assert.equal(early.status, 1, early.output)
  assert.match(early.output, /src\/core\/a\.ts/)
  assert.equal(record(site).version, base)
  site.write({ 'src/core/a.ts': SHARED.replace('three', 'both') })
  const done = run(site.dir, 'update', '--continue')
  assert.equal(done.status, 0, done.output)
  assert.equal(record(site).version, target)
  assert.equal((record(site) as { pending?: string }).pending, undefined)
  assert.equal(site.read('src/core/a.ts'), SHARED.replace('three', 'both'))
})

void test('an executable file keeps its executable bit', () => {
  const starter = repository()
  starter.commit({ 'starter.json': manifest(), 'src/core/run.sh': '#!/bin/sh\n' })
  starter.git('update-index', '--chmod=+x', 'src/core/run.sh')
  starter.git('commit', '-q', '-m', 'exec')
  const version = starter.git('rev-parse', 'HEAD')
  const site = repository()
  site.commit({
    'README.md': 'site\n',
    '.starter.json': JSON.stringify({
      repository: starter.dir,
      version,
      pieces: ['deploy', 'core'],
      ignore: [],
    }),
  })
  assert.equal(run(site.dir, 'update').status, 0)
  assert.ok(statSync(join(site.dir, 'src/core/run.sh')).mode & 0o100)
})

void test('a deleted file’s emptied folder goes too', () => {
  const { site } = setup(
    { 'src/core/gone/a.ts': SHARED, 'src/core/b.ts': SHARED },
    {
      'src/core/gone/a.ts': null,
    },
  )
  assert.equal(run(site.dir, 'update').status, 0)
  assert.ok(!existsSync(join(site.dir, 'src/core/gone')))
  assert.ok(existsSync(join(site.dir, 'src/core')))
})

void test('the report is named after the site, and written before the version is recorded', () => {
  const { site } = setup({ 'src/core/a.ts': SHARED }, { 'src/core/a.ts': SHARED + 'x\n' })
  const result = run(site.dir, 'update')
  const report = /(\S+starter-update-\S+\.md)/.exec(result.output)?.[1] ?? ''
  assert.ok(report.includes(basename(site.dir)), report)
})

void test('a conflict in the update tool itself is flagged first', () => {
  const tool = 'scripts/starter-update.mjs'
  const { site, target } = setup({ [tool]: SHARED }, { [tool]: SHARED.replace('two', 'starter') })
  site.commit({ [tool]: SHARED.replace('two', 'site') })
  // Run as the target's own tool (K2e): these fake contents are not a tool to start.
  const { SITE_STARTER_REPOSITORY: _machineKit, ...env } = process.env
  const result = spawnSync(process.execPath, [TOOL, 'update'], {
    cwd: site.dir,
    encoding: 'utf8',
    env: { ...env, STARTER_UPDATE_TOOL: target, STARTER_UPDATE_REPORT_DIR: site.dir },
  })
  assert.equal(result.status, 1)
  assert.match(`${result.stdout}${result.stderr}`, /l’outil de mise à jour lui-même/)
})

void test('a file that moved to a piece the site lacks is reported, not touched', () => {
  const { site } = setup(
    { 'src/core/moved.ts': 'v1\n' },
    {
      'src/core/moved.ts': 'v2\n',
      'starter.json': manifest({
        orders: {
          requires: ['core'],
          module: 'orders',
          files: ['src/modules/orders/**', 'src/core/moved.ts'],
        },
      }),
    },
  )
  const result = run(site.dir, 'update')
  assert.equal(result.status, 0, result.output)
  assert.equal(site.read('src/core/moved.ts'), 'v1\n')
  assert.match(result.output, /brique absente[\s\S]*src\/core\/moved\.ts/)
})

void test('adopt prints the pieces it records, requirements included', () => {
  const starter = repository()
  const version = starter.commit({ 'starter.json': manifest() })
  const site = repository()
  site.commit({ 'README.md': 'site\n' })
  const result = run(site.dir, 'adopt', version, 'orders', '--repository', starter.dir)
  assert.equal(result.status, 0, result.output)
  assert.match(result.output, /deploy, core, orders/)
})

// A starter whose core holds the deploy files, with an accounts piece that has deploy lines.
const deployManifest = () => {
  const parsed = JSON.parse(
    manifest({
      accounts: {
        requires: ['core'],
        module: 'accounts',
        files: ['src/modules/accounts/**'],
        secrets: ['ACCOUNTS_SECRET'],
        rateLimitedPaths: ['Path(`/api/auth/magic`)'],
      },
    }),
  ) as { pieces: { core: { files: string[] } } }
  parsed.pieces.core.files.push('.github/**', 'docker-compose.prod.yml', '.env.example')
  return JSON.stringify(parsed)
}
const workflow = (accounts: boolean) =>
  lines(
    '    env:',
    '      APP_SECRET: ${{ secrets.APP_SECRET }}',
    ...(accounts ? ['      ACCOUNTS_SECRET: ${{ secrets.ACCOUNTS_SECRET }}'] : []),
    '    steps: []',
  )
const compose = (accounts: boolean, image = 'app:1') =>
  lines(
    `    image: ${image}`,
    '    environment:',
    '      APP_SECRET: ${APP_SECRET:?requis}',
    ...(accounts ? ['      ACCOUNTS_SECRET: ${ACCOUNTS_SECRET:-}'] : []),
    `      - 'rule=(Path(\`/api/users/login\`)${accounts ? ' || Path(`/api/auth/magic`)' : ''})'`,
  )
const envExample = (accounts: boolean) =>
  lines(
    'APP_SECRET=',
    ...(accounts ? ['# ACCOUNTS_SECRET: visitor accounts.', 'ACCOUNTS_SECRET='] : []),
  )
const deployFiles = (accounts: boolean, image = 'app:1') => ({
  '.github/workflows/deploy.yml': workflow(accounts),
  'docker-compose.prod.yml': compose(accounts, image),
  '.env.example': envExample(accounts),
})

void test('the deploy lines of a piece the site lacks never arrive with an update', () => {
  const { site } = setup(deployFiles(false), {
    'starter.json': deployManifest(),
    ...deployFiles(true, 'app:2'),
  })
  const result = run(site.dir, 'update')
  assert.equal(result.status, 0, result.output)
  for (const [path, content] of Object.entries(deployFiles(false, 'app:2')))
    assert.equal(site.read(path), content, path)
})

void test('the deploy lines a site removed with its piece stay removed, without conflict', () => {
  const starter = repository()
  const base = starter.commit({ 'starter.json': deployManifest(), ...deployFiles(true) }, 'base')
  const site = repository()
  site.commit({
    ...deployFiles(false),
    'package.json': '{}',
    '.starter.json': JSON.stringify({
      repository: starter.dir,
      version: base,
      pieces: ['deploy', 'core'],
      ignore: [],
    }),
  })
  // The starter edits the lines right next to the removed ones.
  const next = deployFiles(true, 'app:2')
  next['.github/workflows/deploy.yml'] = next['.github/workflows/deploy.yml'].replace(
    'steps: []',
    'steps: [checkout]',
  )
  starter.commit(next)
  const result = run(site.dir, 'update')
  assert.equal(result.status, 0, result.output)
  assert.equal(
    site.read('.github/workflows/deploy.yml'),
    workflow(false).replace('steps: []', 'steps: [checkout]'),
  )
  assert.equal(site.read('docker-compose.prod.yml'), compose(false, 'app:2'))
  // A site with the piece gets its lines.
  const withAccounts = setup(
    deployFiles(true),
    {
      'starter.json': deployManifest(),
      ...deployFiles(true, 'app:2'),
    },
    ['deploy', 'core', 'accounts'],
  )
  assert.equal(run(withAccounts.site.dir, 'update').status, 0)
  assert.equal(withAccounts.site.read('docker-compose.prod.yml'), compose(true, 'app:2'))
})

void test('the real deploy files lose every line of a piece left out, and only those', async () => {
  const { absentDeployItems, withoutDeployItems } =
    await import('../scripts/starter/absent-pieces.mjs')
  const real = JSON.parse(readFileSync('starter.json', 'utf8')) as {
    pieces: Record<string, { secrets?: string[]; rateLimitedPaths?: string[] }>
  }
  const all = Object.keys(real.pieces)
  for (const [name, piece] of Object.entries(real.pieces)) {
    const items = absentDeployItems(
      [real as never],
      all.filter((other) => other !== name),
    )
    for (const path of [
      '.github/workflows/deploy.yml',
      'docker-compose.prod.yml',
      '.env.example',
    ]) {
      const text = readFileSync(path, 'utf8')
      const left = withoutDeployItems(path, text, items)
      for (const secret of piece.secrets ?? [])
        assert.doesNotMatch(left, new RegExp(`\\b${secret}\\b`), `${name}: ${path}`)
      for (const rule of piece.rateLimitedPaths ?? []) {
        if (path === 'docker-compose.prod.yml') assert.ok(text.includes(rule), rule)
        assert.ok(!left.includes(rule), `${name}: ${rule}`)
      }
      // Nothing else changes: a piece without deploy lines leaves the files as they are.
      if (!piece.secrets?.length && !piece.rateLimitedPaths?.length) assert.equal(left, text)
    }
  }
})

void test('add names the rate-limited paths the new module needs', () => {
  const starter = repository()
  const version = starter.commit({ 'starter.json': deployManifest(), 'src/core/a.ts': SHARED })
  const site = repository()
  site.commit({
    'src/core/a.ts': SHARED,
    '.starter.json': JSON.stringify({
      repository: starter.dir,
      version,
      pieces: ['deploy', 'core'],
      ignore: [],
    }),
  })
  const result = run(site.dir, 'add', 'accounts')
  assert.equal(result.status, 0, result.output)
  assert.match(result.output, /routeur -auth.*Path\(`\/api\/auth\/magic`\)/)
})

// `check`: every file the starter gives this site, against the starter at the site's version.
void test('check passes on a site aligned with its version; per-site and ignored files never count', () => {
  const { site } = setup({ 'src/core/a.ts': SHARED, 'src/site/b.ts': 'site\n' }, {})
  site.commit({ 'src/site/b.ts': 'mine\n', 'package.json': '{}' })
  const result = run(site.dir, 'check')
  assert.equal(result.status, 0, result.output)
  assert.match(result.output, /aligné/)
})

void test('check fails on a shared file changed here, naming it and how to fix it', () => {
  const { site, base } = setup({ 'src/core/a.ts': SHARED, 'src/core/c.ts': SHARED }, {})
  site.commit({ 'src/core/a.ts': SHARED + 'local\n', 'src/core/c.ts': null })
  const result = run(site.dir, 'check')
  assert.equal(result.status, 1, result.output)
  assert.match(result.output, /src\/core\/a\.ts/)
  assert.match(result.output, /src\/core\/c\.ts \(absent ici\)/)
  assert.match(result.output, new RegExp(`git show ${base.slice(0, 7)}:src/core/a\\.ts`))
  assert.match(result.output, /site-starter/)
})

void test('check accepts a known difference with its reason, and refuses a known one gone', () => {
  const { site } = setup({ 'src/core/a.ts': SHARED, 'src/core/c.ts': SHARED }, {})
  const known = (paths: Record<string, string>) => {
    const current = JSON.parse(site.read('.starter.json') ?? '{}') as Record<string, unknown>
    return JSON.stringify({ ...current, known: paths })
  }
  site.commit({
    'src/core/a.ts': SHARED + 'local\n',
    '.starter.json': known({ 'src/core/a.ts': 'à porter dans le kit' }),
  })
  const accepted = run(site.dir, 'check')
  assert.equal(accepted.status, 0, accepted.output)
  assert.match(accepted.output, /src\/core\/a\.ts : à porter dans le kit/)
  site.commit({ '.starter.json': known({ 'src/core/c.ts': 'plus vrai' }), 'src/core/a.ts': SHARED })
  const gone = run(site.dir, 'check')
  assert.equal(gone.status, 1, gone.output)
  assert.match(gone.output, /« known » sans écart[^]*src\/core\/c\.ts/)
})

void test('check accepts a file identical to a starter series ahead, read from --repository', () => {
  const { starter, site } = setup({ 'src/core/a.ts': SHARED }, {})
  const series = starter.commit({ 'src/core/a.ts': SHARED + 'series\n' }, 'series')
  const current = JSON.parse(site.read('.starter.json') ?? '{}') as Record<string, unknown>
  site.commit({
    'src/core/a.ts': SHARED + 'series\n',
    '.starter.json': JSON.stringify({
      ...current,
      repository: 'owner/unreachable',
      ahead: [series],
    }),
  })
  const ahead = run(site.dir, 'check', '--repository', starter.dir)
  assert.equal(ahead.status, 0, ahead.output)
  assert.match(ahead.output, new RegExp(`src/core/a\\.ts : série ${series.slice(0, 7)}`))
  site.commit({ 'src/core/a.ts': SHARED + 'series, then changed here\n' })
  const changed = run(site.dir, 'check', '--repository', starter.dir)
  assert.equal(changed.status, 1, changed.output)
})

void test('check compares the deploy files as an update writes them, never their raw bytes', () => {
  // The site lacks `accounts`: its deploy lines (workflow, compose, .env.example) never arrive.
  const { site } = setup({ 'starter.json': deployManifest(), ...deployFiles(true) }, {})
  site.commit(deployFiles(false))
  const aligned = run(site.dir, 'check')
  assert.equal(aligned.status, 0, aligned.output)
  assert.match(aligned.output, /Kit aligné : [1-9]/)
  // The raw starter files, the absent piece's lines included, are not what an update leaves.
  site.commit(deployFiles(true))
  const raw = run(site.dir, 'check')
  assert.equal(raw.status, 1, raw.output)
  for (const path of Object.keys(deployFiles(true)))
    assert.match(raw.output, new RegExp(path.replace(/\./g, '\\.')))
})

void test('a blob id computed here is git’s own; deploy lines only ever change the files said so', async () => {
  const { blobId } = await import('../scripts/starter/git.mjs')
  const { holdsDeployItems, withoutDeployItems } =
    await import('../scripts/starter/absent-pieces.mjs')
  const repo = repository()
  for (const content of ['', 'one\n', 'é\u0000binaire']) {
    writeFileSync(join(repo.dir, 'f'), content)
    assert.equal(blobId(Buffer.from(content)), repo.git('hash-object', 'f'))
  }
  const absent = { secrets: ['ACCOUNTS_SECRET'], rateLimitedPaths: ['Path(`/api/auth/magic`)'] }
  for (const [path, content] of Object.entries({
    ...deployFiles(true),
    '.github/workflows/nested/x.yml': workflow(true),
    'deploy/compose.yml': compose(true),
    'src/core/env.ts': envExample(true),
  }))
    assert.equal(
      withoutDeployItems(path, content, absent) !== content,
      holdsDeployItems(path),
      path,
    )
})

// The site's own secrets in the deploy workflows (scripts/starter/workflow-secrets.mjs): a block
// written from the site's site.config.json, never the starter's names, and never a drift.
const SECRETS_BEGIN =
  '      # Secrets du site, un par un (site.config.json : deploy.requiredSecrets, optionalSecrets).'
const SECRETS_HINT =
  '      # Écrit par node scripts/workflow-secrets.mjs --ecrire : ne pas modifier à la main.'
const secretsWorkflow = (names: string[], step = 'steps: []') =>
  lines(
    '    env:',
    SECRETS_BEGIN,
    SECRETS_HINT,
    ...names.map((name) => `      ${name}: \${{ secrets.${name} }}`),
    '      # Fin des secrets du site.',
    `    ${step}`,
  )
const secretsConfig = (optionalSecrets: string[]) =>
  JSON.stringify({ deploy: { requiredSecrets: ['POSTGRES_PASSWORD'], optionalSecrets } })

void test('update and check keep the site’s own secrets in the deploy workflow, never the starter’s', () => {
  const kit = ['POSTGRES_PASSWORD', 'KIT_ONLY_SECRET']
  const own = ['POSTGRES_PASSWORD', 'SITE_SECRET']
  const { site } = setup(
    { 'starter.json': deployManifest(), '.github/workflows/deploy.yml': secretsWorkflow(kit) },
    { '.github/workflows/deploy.yml': secretsWorkflow(kit, 'steps: [deploy]') },
  )
  site.commit({
    'site.config.json': secretsConfig(['SITE_SECRET']),
    '.github/workflows/deploy.yml': secretsWorkflow(own),
  })
  const result = run(site.dir, 'update')
  assert.equal(result.status, 0, result.output)
  // The starter's change arrives, the block stays the site's.
  assert.equal(site.read('.github/workflows/deploy.yml'), secretsWorkflow(own, 'steps: [deploy]'))
  site.commit({})
  const aligned = run(site.dir, 'check')
  assert.equal(aligned.status, 0, aligned.output)
  // A block out of step with site.config.json is a drift.
  site.commit({ 'site.config.json': secretsConfig(['SITE_SECRET', 'NEW_SECRET']) })
  const stale = run(site.dir, 'check')
  assert.equal(stale.status, 1, stale.output)
  assert.match(stale.output, /\.github\/workflows\/deploy\.yml/)
})

// A branch of the starter that gathers the week (`branch` in .starter.json, e.g. « prochaine »).
const withRecord = (site: ReturnType<typeof repository>, extra: Record<string, unknown>) =>
  JSON.stringify({
    ...(JSON.parse(site.read('.starter.json') ?? '{}') as Record<string, unknown>),
    ...extra,
  })

void test('update follows the branch of .starter.json, read from SITE_STARTER_REPOSITORY', () => {
  const { starter, site } = setup({ 'src/core/a.ts': SHARED }, {})
  starter.git('checkout', '-q', '-b', 'prochaine')
  const week = starter.commit({ 'src/core/a.ts': SHARED + 'week\n' }, 'the week')
  starter.git('checkout', '-q', 'main')
  starter.commit({ 'src/core/a.ts': SHARED + 'main\n' }, 'main moves on')
  site.commit({
    '.starter.json': withRecord(site, { repository: 'owner/unreachable', branch: 'prochaine' }),
  })
  const result = spawnSync(process.execPath, [TOOL, 'update'], {
    cwd: site.dir,
    encoding: 'utf8',
    env: {
      ...process.env,
      SITE_STARTER_REPOSITORY: starter.dir,
      STARTER_UPDATE_REPORT_DIR: tmpdir(),
    },
  })
  assert.equal(result.status, 0, `${result.stdout}${result.stderr}`)
  assert.equal(site.read('src/core/a.ts'), SHARED + 'week\n')
  assert.equal(record(site).version, week)
  // The repository stays the one of the record: the variable is this machine's, never written.
  assert.equal(
    (JSON.parse(site.read('.starter.json') ?? '{}') as { repository: string }).repository,
    'owner/unreachable',
  )
})

void test('check accepts a file of a later commit of the branch, and refuses a version off it', () => {
  const { starter, site, base } = setup({ 'src/core/a.ts': SHARED, 'src/core/b.ts': SHARED }, {})
  starter.git('checkout', '-q', '-b', 'prochaine')
  const later = starter.commit({ 'src/core/a.ts': SHARED + 'later\n' }, 'later on the branch')
  starter.git('checkout', '-q', 'main')
  site.commit({
    'src/core/a.ts': SHARED + 'later\n',
    '.starter.json': withRecord(site, { branch: 'prochaine' }),
  })
  const taken = run(site.dir, 'check')
  assert.equal(taken.status, 0, taken.output)
  assert.match(taken.output, new RegExp(`src/core/a\\.ts : prochaine ${later.slice(0, 7)}`))
  // A version the branch does not hold: the site was updated from somewhere else.
  const elsewhere = starter.commit({ 'src/core/b.ts': SHARED + 'main\n' }, 'off the branch')
  site.commit({
    'src/core/a.ts': SHARED,
    'src/core/b.ts': SHARED + 'main\n',
    '.starter.json': withRecord(site, { version: elsewhere }),
  })
  const off = run(site.dir, 'check')
  assert.equal(off.status, 1, off.output)
  assert.match(off.output, new RegExp(`${elsewhere.slice(0, 7)} n’est pas un commit de prochaine`))
  assert.ok(base)
})

void test('K7: a brick the kit cedes stays in the site that has it, as its own, and leaves its record', () => {
  const ceded = JSON.stringify({
    ...JSON.parse(manifest()),
    cededPieces: { orders: 'le commerce est cédé aux sites qui vendent (test)' },
  })
  // orders gone from the kit's pieces at the target, its files gone from the kit.
  const withoutOrders = JSON.parse(ceded) as { pieces: Record<string, unknown> }
  delete withoutOrders.pieces['orders']
  const { site, starter } = setup(
    { 'src/modules/orders/cart.ts': SHARED, 'src/core/a.ts': SHARED },
    {
      'starter.json': JSON.stringify(withoutOrders),
      'src/modules/orders/cart.ts': null,
    },
    ['deploy', 'core', 'orders'],
  )
  site.commit({ 'src/modules/orders/cart.ts': SHARED + 'local\n' })
  const result = run(site.dir, 'update')
  assert.equal(result.status, 0, result.output)
  assert.equal(site.read('src/modules/orders/cart.ts'), SHARED + 'local\n')
  const record = JSON.parse(site.read('.starter.json') ?? '{}') as { pieces: string[] }
  assert.deepEqual(record.pieces, ['deploy', 'core'])
  assert.match(result.output, /Briques cédées au site[^\n]*\n {2}- orders \(le commerce est cédé/)
  // No longer the kit's: the alignment check does not ask for them.
  const checked = run(site.dir, 'check', '--repository', starter.dir)
  assert.equal(checked.status, 0, checked.output)
})

void test('K7: a site without the ceded brick sees nothing of it', () => {
  const withCession = JSON.parse(manifest()) as { pieces: Record<string, unknown> }
  delete withCession.pieces['orders']
  const { site } = setup(
    { 'src/core/a.ts': SHARED },
    {
      'starter.json': JSON.stringify({
        ...withCession,
        cededPieces: { orders: 'cédé (test)' },
      }),
    },
  )
  const result = run(site.dir, 'update')
  assert.equal(result.status, 0, result.output)
  assert.doesNotMatch(result.output, /Briques cédées/)
  assert.deepEqual(
    (JSON.parse(site.read('.starter.json') ?? '{}') as { pieces: string[] }).pieces,
    ['deploy', 'core'],
  )
})

void test('K7: a ceded brick needs its reason, and cannot still be one of the kit’s', async () => {
  const { parseManifest } = (await import('../scripts/starter/manifest.mjs')) as {
    parseManifest: (json: string) => unknown
  }
  const base = JSON.parse(manifest()) as Record<string, unknown>
  assert.throws(
    () => parseManifest(JSON.stringify({ ...base, cededPieces: { addresses: '' } })),
    /cededPieces\.addresses sans raison/,
  )
  assert.throws(
    () => parseManifest(JSON.stringify({ ...base, cededPieces: { orders: 'encore là' } })),
    /cededPieces\.orders est encore une brique du kit/,
  )
})
