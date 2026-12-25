// Trivy, on the machine and in CI (scripts/security-scan.mjs, pnpm securite, job `security`).
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  FLOOR,
  TRIVY_VERSION,
  checkIgnoreFile,
  findings,
  missingTrivy,
  severities,
  trivyArgs,
  IMAGE_SKIPPED_FILES,
  writeProof,
} from '../scripts/security-scan.mjs'
import { parseSite } from '../src/core/site'

const read = (path: string) => readFileSync(path, 'utf8')
const site = JSON.parse(read('site.config.json')) as Record<string, unknown>

void test('sans réglage, chaque site garde le même seuil : HIGH et CRITICAL', () => {
  assert.deepEqual(severities(undefined), ['HIGH', 'CRITICAL'])
  assert.deepEqual(FLOOR, ['HIGH', 'CRITICAL'])
  // The starter's own configuration sets nothing: the default is what every site gets.
  assert.equal(site['security'], undefined)
})

void test('un site peut ajouter MEDIUM, jamais retirer HIGH ou CRITICAL', () => {
  assert.deepEqual(severities({ severity: ['CRITICAL', 'MEDIUM', 'HIGH'] }), [
    'MEDIUM',
    'HIGH',
    'CRITICAL',
  ])
  assert.throws(() => severities({ severity: ['CRITICAL'] }), /HIGH manque/)
  assert.throws(() => severities({ severity: ['HIGH', 'CRITICAL', 'GRAVE'] }), /attendu/)
  assert.throws(() => severities({ severity: ['HIGH', 'CRITICAL'], skip: true }), /attendu/)
  // The configuration schema says the same, so a site sees it as soon as it loads.
  assert.doesNotThrow(() =>
    parseSite({ ...site, security: { severity: ['MEDIUM', 'HIGH', 'CRITICAL'] } }),
  )
  assert.throws(() => parseSite({ ...site, security: { severity: ['CRITICAL'] } }))
})

void test('une exception dit pourquoi et finit à une date', () => {
  const today = '2026-12-04'
  const ok = checkIgnoreFile(
    '# Pas de version corrigée compatible ; attendre Payload 3.91.\nCVE-2026-1 exp:2027-01-31\n',
    '.trivyignore.site',
    today,
  )
  assert.deepEqual(ok, { entries: ['CVE-2026-1 exp:2027-01-31'], errors: [] })

  const errors = (text: string) =>
    checkIgnoreFile(text, '.trivyignore.site', today).errors.join('\n')
  assert.match(errors('CVE-2026-1 exp:2027-01-31\n'), /ligne 1 : écrire la raison/)
  assert.match(errors('# raison\nCVE-2026-1\n'), /ligne 2 : .* exp:AAAA-MM-JJ/)
  assert.match(errors('# raison\nCVE-2026-1 exp:2026-12-03\n'), /a expiré le 2026-12-03/)
  assert.match(errors('# raison\nCVE-2026-1 exp:2026-13-45\n'), /invalide/)
  // A blank line ends a reason: each exception has its own.
  assert.match(
    errors('# raison\nCVE-2026-1 exp:2027-01-31\n\nCVE-2026-2 exp:2027-01-31\n'),
    /ligne 4/,
  )
})

void test('les exceptions partagées du starter sont en règle', () => {
  const today = new Date().toISOString().slice(0, 10)
  assert.deepEqual(checkIgnoreFile(read('.trivyignore'), '.trivyignore', today).errors, [])
})

void test('le dépôt : dépendances (développement compris), secrets et Dockerfile, failles corrigeables', () => {
  const args = trivyArgs({
    kind: 'repo',
    target: '.',
    severity: ['HIGH', 'CRITICAL'],
    ignoreFile: '/tmp/ignore',
    skip: { dirs: ['node_modules'], files: ['.env'] },
  })
  assert.deepEqual(args.slice(0, 3), ['fs', '--scanners', 'vuln,secret,misconfig'])
  for (const flag of ['--include-dev-deps', '--ignore-unfixed'])
    assert.ok(args.includes(flag), flag)
  assert.equal(args[args.indexOf('--severity') + 1], 'HIGH,CRITICAL')
  assert.equal(args[args.indexOf('--exit-code') + 1], '1')
  assert.equal(args[args.indexOf('--ignorefile') + 1], '/tmp/ignore')
  assert.equal(args[args.indexOf('--skip-files') + 1], '.env')
  assert.equal(args.at(-1), '.')
  const image = trivyArgs({ kind: 'image', target: 'app:ci', severity: FLOOR, ignoreFile: 'i' })
  assert.deepEqual(image.slice(0, 3), ['image', '--scanners', 'vuln'])
  assert.ok(image.includes('--ignore-unfixed'))
  assert.equal(image.at(-1), 'app:ci')
})

void test('une image : les archives Java ne sont pas lues (pas de base Java de 1 Go à chaque passage)', () => {
  const image = trivyArgs({ kind: 'image', target: 'app:ci', severity: FLOOR, ignoreFile: 'i' })
  const skipped = image.flatMap((arg, i) => (image[i - 1] === '--skip-files' ? [arg] : []))
  assert.deepEqual(skipped, [...IMAGE_SKIPPED_FILES])
  assert.ok(skipped.includes('**/*.jar'))
  // The repository scan keeps every file it read before (its lockfile, secrets, Dockerfile).
  const repo = trivyArgs({ kind: 'repo', target: '.', severity: FLOOR, ignoreFile: 'i' })
  assert.ok(!repo.includes('**/*.jar'))
  // The CI caches the vulnerability database only, never a Java database.
  const action = read('.github/actions/trivy/action.yml')
  assert.match(action, /path: ~\/\.cache\/trivy\/db\n/)
  assert.doesNotMatch(action, /java-db/)
})

void test('sans Trivy, la vérification le dit et donne la commande, sans rien installer', () => {
  assert.match(missingTrivy('darwin'), /Trivy est introuvable[\s\S]*brew install trivy/)
  assert.match(missingTrivy('linux'), /trivy\.dev/)
  const result = spawnSync(process.execPath, ['scripts/security-scan.mjs'], {
    encoding: 'utf8',
    env: { ...process.env, PATH: '/nonexistent' },
  })
  assert.equal(result.status, 2)
  assert.match(result.stderr, /Trivy est introuvable/)
})

void test('la preuve écrit une dépendance vulnérable et un faux secret hors du dépôt, et les reconnaît', () => {
  const dir = mkdtempSync(join(tmpdir(), 'preuve-'))
  try {
    writeProof(dir)
    assert.deepEqual(readdirSync(dir).sort(), ['config.js', 'package-lock.json'])
    assert.match(read(join(dir, 'config.js')), /ghp_[A-Za-z0-9]{36}/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  // The fake token is assembled at run time: the repository holds no secret-shaped string.
  assert.doesNotMatch(read('scripts/security-scan.mjs'), /ghp_[A-Za-z0-9]{36}/)
  assert.deepEqual(
    findings({
      Results: [
        {
          Target: 'package-lock.json',
          Vulnerabilities: [
            { PkgName: 'minimist', InstalledVersion: '1.2.5', VulnerabilityID: 'CVE-2021-44906' },
          ],
        },
        { Target: 'config.js', Secrets: [{ RuleID: 'github-pat' }] },
      ],
    }),
    { vulnerabilities: ['minimist@1.2.5 CVE-2021-44906'], secrets: ['config.js github-pat'] },
  )
})

void test('la CI lance la même vérification, avec Trivy épinglé et la base en cache', () => {
  const action = read('.github/actions/trivy/action.yml')
  assert.match(action, /aquasecurity\/setup-trivy@[0-9a-f]{40} /)
  assert.match(action, /actions\/cache@[0-9a-f]{40} /)
  assert.ok(action.includes(`version: v${TRIVY_VERSION}\n`), 'même version en CI et dans le script')
  assert.match(action, /path: ~\/\.cache\/trivy/)
  const ci = read('.github/workflows/ci.yml')
  const security = ci.slice(ci.indexOf('\n  security:\n'), ci.indexOf('\n  container:\n'))
  assert.match(security, /uses: \.\/\.github\/actions\/trivy\n/)
  assert.match(security, /run: node scripts\/security-scan\.mjs\n/)
  assert.match(security, /run: node scripts\/security-scan\.mjs --preuve$/m)
  // No `if:`: a new advisory comes without any change to the repository.
  assert.doesNotMatch(security, /\n    if:/)
  const container = ci.slice(ci.indexOf('\n  container:\n'))
  // The images built once for the tests, scanned before anything publishes them.
  assert.ok(
    container.indexOf('deploy/smoke.py') <
      container.indexOf('node scripts/security-scan.mjs --image app:ci --image app:ci-ops') &&
      container.indexOf('--image app:ci-ops') < container.indexOf('docker push'),
  )
  const manifest = JSON.parse(read('package.json')) as { scripts: Record<string, string> }
  assert.equal(manifest.scripts['securite'], 'node scripts/security-scan.mjs')
})

void test('Trivy, quand il est là, refuse vraiment (sinon la preuve tourne dans le job security de la CI)', (t) => {
  if (spawnSync('trivy', ['--version']).status !== 0) {
    t.skip('Trivy absent ici : la CI lance node scripts/security-scan.mjs --preuve')
    return
  }
  const result = spawnSync(process.execPath, ['scripts/security-scan.mjs', '--preuve'], {
    encoding: 'utf8',
  })
  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.match(result.stdout, /Preuve faite : .*minimist@1\.2\.5.*github-pat/)
})
