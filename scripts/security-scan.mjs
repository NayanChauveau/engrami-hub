#!/usr/bin/env node
/**
 * Trivy, the same check on the machine and in CI (pnpm securite; .github/workflows/ci.yml).
 *
 *   node scripts/security-scan.mjs                     the repository: known flaws of every
 *                                                       dependency of the lockfile (dev ones too),
 *                                                       secrets, Dockerfile mistakes
 *   node scripts/security-scan.mjs --image <ref>…      built images (CI, job `container`)
 *   node scripts/security-scan.mjs --preuve            proof that the check refuses: a vulnerable
 *                                                       dependency and a fake secret, written to a
 *                                                       temporary folder, must both be reported
 *
 * Fails on HIGH and CRITICAL flaws that have a fix (--ignore-unfixed). A site may add MEDIUM or
 * LOW (site.config.json, security.severity), never drop HIGH or CRITICAL: the floor is the same
 * for every site. Exceptions live in `.trivyignore` (the starter's, shared by every site) and
 * `.trivyignore.site` (the site's own); each one says why above it and ends on a date
 * (`exp:AAAA-MM-JJ`), after which it no longer applies and the check refuses it.
 *
 * Runs with Node alone (no dependency): CI calls it before any install. Never installs Trivy:
 * when it is missing, it says how to.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** The version CI installs (.github/actions/trivy/action.yml); a test keeps both equal. */
export const TRIVY_VERSION = '0.76.2'
export const FLOOR = ['HIGH', 'CRITICAL']
const LEVELS = ['UNKNOWN', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL']
export const IGNORE_FILES = ['.trivyignore', '.trivyignore.site']
/** Files of an image Trivy never reads (trivyArgs): Java archives, which Node.js never runs. */
export const IMAGE_SKIPPED_FILES = ['**/*.jar', '**/*.war', '**/*.ear']
/** Never scanned, even when git cannot list what it ignores. */
const ALWAYS_SKIPPED = ['node_modules', '**/node_modules', '.next', '.claude', 'storage']

/**
 * The severities that fail the check: the floor, plus what the site adds.
 * @param {unknown} security site.config.json's `security` (absent: the floor)
 * @returns {string[]}
 */
export function severities(security) {
  if (security === undefined || security === null) return [...FLOOR]
  const extra = /** @type {{ severity?: unknown }} */ (security).severity
  if (
    typeof security !== 'object' ||
    Object.keys(security).some((key) => key !== 'severity') ||
    !Array.isArray(extra) ||
    extra.some((level) => !LEVELS.includes(level))
  )
    throw new Error(
      `site.config.json, security : { "severity": [${LEVELS.map((l) => `"${l}"`).join(', ')}] } attendu.`,
    )
  const missing = FLOOR.filter((level) => !extra.includes(level))
  if (missing.length)
    throw new Error(
      `site.config.json, security.severity : ${missing.join(' et ')} manque. Le seuil commun à tous les sites (HIGH et CRITICAL) ne se retire pas ; une faille à accepter va dans .trivyignore.site, avec sa raison et sa date limite.`,
    )
  return LEVELS.filter((level) => extra.includes(level))
}

/**
 * Checks an exception file: each entry has its reason (a comment just above) and its end date,
 * not passed yet.
 * @param {string} text @param {string} name @param {string} today AAAA-MM-JJ
 * @returns {{ entries: string[], errors: string[] }}
 */
export function checkIgnoreFile(text, name, today) {
  const entries = []
  const errors = []
  let reason = false
  text.split('\n').forEach((raw, index) => {
    const line = raw.trim()
    const where = `${name}, ligne ${index + 1}`
    if (line === '') {
      reason = false
      return
    }
    if (line.startsWith('#')) {
      reason ||= line.replace(/^#+/, '').trim() !== ''
      return
    }
    const match = /^(\S+)\s+exp:(\d{4}-\d{2}-\d{2})$/.exec(line)
    if (!match) errors.push(`${where} : « ${line} » doit finir par sa date limite, exp:AAAA-MM-JJ.`)
    else if (Number.isNaN(Date.parse(`${match[2]}T00:00:00Z`)))
      errors.push(`${where} : date « ${match[2]} » invalide.`)
    else if (match[2] < today)
      errors.push(
        `${where} : l’exception ${match[1]} a expiré le ${match[2]}. La retirer (la faille est corrigée) ou la prolonger en redisant pourquoi.`,
      )
    if (!reason) errors.push(`${where} : écrire la raison en commentaire juste au-dessus.`)
    entries.push(line)
  })
  return { entries, errors }
}

/**
 * What git ignores in `dir` (node_modules, .env, builds, worktrees…): CI never sees it, the
 * machine should not scan it either (a local .env holds real secrets).
 * @param {string} dir @returns {{ dirs: string[], files: string[] }}
 */
export function ignoredByGit(dir) {
  const listed = spawnSync(
    'git',
    ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'],
    { cwd: dir, encoding: 'utf8' },
  )
  const paths = listed.status === 0 ? listed.stdout.split('\0').filter(Boolean) : []
  return {
    dirs: [
      ...new Set([
        ...ALWAYS_SKIPPED,
        ...paths.filter((p) => p.endsWith('/')).map((p) => p.slice(0, -1)),
      ]),
    ],
    files: paths.filter((p) => !p.endsWith('/')),
  }
}

/**
 * Trivy's arguments.
 * @param {{ kind: 'repo' | 'image', target: string, severity: string[], ignoreFile: string,
 *   skip?: { dirs: string[], files: string[] }, format?: 'table' | 'json' }} scan
 * @returns {string[]}
 */
export function trivyArgs({ kind, target, severity, ignoreFile, skip, format = 'table' }) {
  const common = [
    '--severity',
    severity.join(','),
    '--ignore-unfixed',
    '--exit-code',
    '1',
    '--ignorefile',
    ignoreFile,
    '--format',
    format,
    '--quiet',
  ]
  // No Java in a Node.js image: the .jar files there are Android build files of an app's native
  // modules (expo-*, react-native-*), which pnpm installs with an optional peer of a server
  // dependency (@better-auth/expo, 8 December 2026). Node never loads them. Scanning them made
  // Trivy download its Java database (about 1 GB) on every run, which filled the runner's disk
  // twice that day (« failed to download Java DB »).
  if (kind === 'image')
    return [
      'image',
      '--scanners',
      'vuln',
      ...common,
      ...IMAGE_SKIPPED_FILES.flatMap((glob) => ['--skip-files', glob]),
      target,
    ]
  return [
    'fs',
    '--scanners',
    'vuln,secret,misconfig',
    // Dev dependencies run on the machine and in CI: Dependabot reports them, so does this.
    '--include-dev-deps',
    ...common,
    ...(skip?.dirs ?? []).flatMap((path) => ['--skip-dirs', path]),
    ...(skip?.files ?? []).flatMap((path) => ['--skip-files', path]),
    target,
  ]
}

/** How to get Trivy, without this script installing anything. */
export function missingTrivy(platform = process.platform) {
  const command =
    platform === 'darwin'
      ? 'brew install trivy'
      : 'voir https://trivy.dev/latest/getting-started/installation/ (paquet de la distribution, ou binaire de la version ci-dessous)'
  return [
    'Trivy est introuvable : la vérification de sécurité ne peut pas tourner.',
    `Pour l’installer : ${command}`,
    `La CI utilise Trivy ${TRIVY_VERSION} (.github/actions/trivy/action.yml).`,
  ].join('\n')
}

const today = () => new Date().toISOString().slice(0, 10)

/** @param {string[]} args @param {{ encoding?: 'utf8' }} [options] */
const trivy = (args, options = {}) =>
  spawnSync('trivy', args, { stdio: options.encoding ? 'pipe' : 'inherit', ...options })

function trivyVersion() {
  const result = spawnSync('trivy', ['--version'], { encoding: 'utf8' })
  if (result.error || result.status !== 0) return null
  return /Version:\s*v?(\S+)/.exec(result.stdout)?.[1] ?? 'inconnue'
}

/** The site's settings and exceptions, merged into one ignore file in `work`. */
function prepare(root, work) {
  const config = JSON.parse(readFileSync(join(root, 'site.config.json'), 'utf8'))
  const severity = severities(config.security)
  const errors = []
  const lines = []
  for (const name of IGNORE_FILES) {
    const path = join(root, name)
    if (!existsSync(path)) continue
    const checked = checkIgnoreFile(readFileSync(path, 'utf8'), name, today())
    errors.push(...checked.errors)
    lines.push(...checked.entries)
  }
  const ignoreFile = join(work, 'trivyignore')
  writeFileSync(ignoreFile, lines.join('\n') + '\n')
  return { severity, ignoreFile, errors }
}

/**
 * A lockfile with a dependency whose flaw is known and fixed (minimist 1.2.5, CVE-2021-44906,
 * critical, fixed in 1.2.6) and a fake GitHub token, written at run time: none of them lives in
 * the repository.
 */
export function writeProof(dir) {
  writeFileSync(
    join(dir, 'package-lock.json'),
    JSON.stringify({
      name: 'preuve',
      version: '1.0.0',
      lockfileVersion: 3,
      packages: {
        '': { name: 'preuve', version: '1.0.0', dependencies: { minimist: '1.2.5' } },
        'node_modules/minimist': {
          version: '1.2.5',
          resolved: 'https://registry.npmjs.org/minimist/-/minimist-1.2.5.tgz',
        },
      },
    }),
  )
  const token = ['ghp', '_', 'Zq8rT2vXw4yB6nD1fH3jK5mP7sU9aC0eG2iL'].join('')
  writeFileSync(join(dir, 'config.js'), `export const token = '${token}'\n`)
}

/** @param {any} report Trivy's JSON @returns {{ vulnerabilities: string[], secrets: string[] }} */
export function findings(report) {
  const results = report?.Results ?? []
  return {
    vulnerabilities: results.flatMap((r) =>
      (r.Vulnerabilities ?? []).map(
        (v) => `${v.PkgName}@${v.InstalledVersion} ${v.VulnerabilityID}`,
      ),
    ),
    secrets: results.flatMap((r) => (r.Secrets ?? []).map((s) => `${r.Target} ${s.RuleID}`)),
  }
}

function main(argv) {
  const version = trivyVersion()
  if (!version) {
    console.error(missingTrivy())
    return 2
  }
  if (version !== TRIVY_VERSION)
    console.log(
      `(Trivy ${version} ici, ${TRIVY_VERSION} en CI : les résultats peuvent différer un peu.)`,
    )
  const root = process.cwd()
  const work = mkdtempSync(join(tmpdir(), 'securite-'))
  try {
    const { severity, ignoreFile, errors } = prepare(root, work)
    if (errors.length) {
      console.error(['Exceptions de Trivy refusées :', ...errors.map((e) => `- ${e}`)].join('\n'))
      return 1
    }
    if (argv[0] === '--preuve') {
      writeProof(work)
      const result = trivy(
        trivyArgs({ kind: 'repo', target: work, severity, ignoreFile, format: 'json' }),
        { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
      )
      const found = findings(JSON.parse(result.stdout || '{}'))
      const refused =
        result.status === 1 &&
        found.vulnerabilities.some((v) => v.startsWith('minimist@1.2.5 ')) &&
        found.secrets.some((s) => s.endsWith(' github-pat'))
      console.log(
        refused
          ? `Preuve faite : Trivy refuse la dépendance vulnérable (${found.vulnerabilities.join(', ')}) et le faux secret (${found.secrets.join(', ')}).`
          : `Preuve manquée : Trivy aurait dû refuser minimist 1.2.5 et le faux jeton GitHub (sortie ${result.status}).\n${result.stderr}`,
      )
      return refused ? 0 : 1
    }
    const images = argv.flatMap((arg, i) => (argv[i - 1] === '--image' ? [arg] : []))
    if (argv.length && (images.length === 0 || images.length * 2 !== argv.length)) {
      console.error('Usage : node scripts/security-scan.mjs [--image <image>…] | --preuve')
      return 2
    }
    const scans = images.length
      ? images.map((target) => ({ kind: /** @type {const} */ ('image'), target }))
      : [{ kind: /** @type {const} */ ('repo'), target: '.', skip: ignoredByGit(root) }]
    let failed = false
    for (const scan of scans) {
      console.log(
        `Trivy (${severity.join(', ')} corrigeables) : ${scan.target === '.' ? 'le dépôt' : scan.target}`,
      )
      const result = trivy(trivyArgs({ ...scan, severity, ignoreFile }))
      if (result.status !== 0) failed = true
    }
    console.log(
      failed
        ? [
            'Sécurité : à corriger.',
            '- Dépendance : la montée de version la plus petite qui corrige (overrides de pnpm-workspace.yaml pour une dépendance indirecte).',
            '- Secret : le retirer du dépôt et le révoquer chez son fournisseur.',
            '- Sinon, une exception motivée et datée dans .trivyignore.site.',
          ].join('\n')
        : 'Sécurité : rien à corriger.',
    )
    return failed ? 1 : 0
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  process.exitCode = main(process.argv.slice(2))
