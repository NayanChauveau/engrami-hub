#!/usr/bin/env node
/**
 * `pnpm audits`: the figures of every quality tool, in one report, before the release's audits
 * (nœud outils-audits-release). Règle du porteur, 5 décembre 2026 : « tout ce qui est automatisable
 * sans IA, on le fait » ; the AI audits then read this report and the files changed since the
 * previous release, never the whole code.
 *
 *   pnpm audits [--avec suite,base,site] [--url http://localhost:3000] [--rapports docs/audits/outils]
 *               [--date AAAA-MM-JJ] [--racine <another site's folder>]
 *
 * The one audit command (revue des outils du 8 décembre 2026 : audit:perf, audit:base et
 * audit:rapport fondus ici). Every tool that needs nothing runs on the whole repository, always:
 * secrets, flaws, semgrep, migrations, copies, complexity, access, Trivy, dead code, the tool
 * counter (inventaire.mjs), the filtered fields without an index (index-base.mjs), the tables
 * without a purge (conservation.mjs), the images without srcset (images.mjs); ZAP when --url
 * names the production build started here. Then the site's own steps (`audits.site.json`:
 * { "etapes": [{ "nom", "commande": [...] }] }).
 *
 * The measures that need more run only when asked (`--avec`), and are otherwise written in the
 * report as skipped, with the command that runs them:
 *   suite  the suite's groups that touch the database and the build (tests/run.mjs with
 *          AUDIT_MESURES: queries seen by pg_stat_statements, Lighthouse, the build's JS and CSS);
 *          Docker and the machine's heavy place;
 *   base   the local development base (scripts/audit/database.mjs): sizes, foreign keys without an
 *          index, sequential reads; `pnpm db:start` first;
 *   site   the site's own measures (src/site/audit.mjs --dossier <mesures>: an app's bundle and
 *          start-up time, an emulator…), when it has some.
 * Their measure files (scripts/audit/measures.mjs) join the same report, compared by metric.
 *
 * Kept by fingerprint (repasse des outils d'un site, morceau 2, 14 December 2026; before, only
 * the day's report could be resumed, and from a commit a few files away): each step's result is
 * kept on the machine under the fingerprint of what it reads at HEAD (its files, TOOL_FILES, the
 * audits' own code, its command), and noted in the machine's one place of results (`kind:
 * 'controle'`). A step whose fingerprint has a result is not run again, whatever the day: after a
 * fix, only the tools that read it run (release of 13 December 2026: 19 steps and 9 minutes again
 * for one Lighthouse page). Nothing is kept nor taken from a folder with changes (the fingerprint
 * reads HEAD). `--complet` runs everything again.
 *
 * Written: `<rapports>/<date>.md` and `.json` (the date in Paris; the site's `rapports` of
 * audits.site.json, read from the main checkout, else REPORTS), compared with the previous
 * report: the blocking findings first, then what moved, then each tool, then the performance
 * measures, then the files changed since the previous release. `pnpm release --pousser` can
 * require a green result of each step on the commit that leaves (release.mjs,
 * `release.exigerAudits`), read in the machine's one place of results.
 * Reads and measures only: nothing is fixed, nothing is pushed.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { collect, graveFindings, render as renderMeasures } from '../audit/measures.mjs'
import { CONTROLES, inScope } from './controles.mjs'
import { enterRoot, option, parisDay } from './outils.mjs'
import { appendEntries, historyFile } from '../instables.mjs'

export const REPORTS = 'docs/audits/outils'
export const SITE_STEPS = 'audits.site.json'
export const SITE_AUDIT = 'src/site/audit.mjs'
/** The measures that need a database, a build or an emulator: run only with `--avec`. */
export const HEAVY = ['suite', 'base', 'site']
const here = dirname(fileURLToPath(import.meta.url))

/**
 * The steps, as commands: pure, so the order and the options are tested.
 * @param {{ url?: string, measures: string, previous?: string, inventory?: string, site?: { nom: string, commande: string[] }[] }} plan
 */
export function steps({ url, measures, previous, inventory, site = [] }) {
  /** @param {string} name @param {string} file @param {string[]} [extra] @returns {{ nom: string, outil: string, commande: string[] }} */
  const tool = (name, file, extra = []) => ({
    nom: name,
    outil: file,
    commande: [
      'node',
      join(here, `${file}.mjs`),
      ...extra,
      '--json',
      join(measures, `${file}.json`),
    ],
  })
  // The catalogue's tools on the whole repository (scripts/qualite/controles.mjs), in its order;
  // ZAP only when --url names a production build started here.
  /** @type {Record<string, string[] | null>} */
  const extra = {
    acces: previous ? ['--avant', previous] : [],
    inventaire: inventory ? ['--avant', inventory] : [],
    zap: url ? ['--url', url] : null,
  }
  return [
    ...inScope('depot').flatMap((controle) => {
      const args = controle.id in extra ? extra[controle.id] : []
      return args ? [tool(/** @type {string} */ (controle.nom.depot), controle.id, args)] : []
    }),
    {
      nom: 'Trivy (failles, secrets, Dockerfile)',
      outil: 'trivy',
      commande: ['node', 'scripts/security-scan.mjs'],
    },
    {
      nom: 'Code mort (knip, cliquet)',
      outil: 'knip',
      commande: ['node', 'scripts/dead-code.mjs'],
    },
    ...site.map((step) => ({ nom: step.nom, outil: step.nom, commande: step.commande })),
  ]
}

/**
 * The files each tool reads: a resumed report runs it again only when one of them changed. The
 * catalogue's tools say theirs (`entrees`, scripts/qualite/controles.mjs); a tool without
 * (gitleaks and Trivy read every file, the tool counter reads the skills, ZAP and the site's own
 * steps are unknown) always runs again.
 * @type {Record<string, RegExp>}
 */
export const TOOL_FILES = {
  ...Object.fromEntries(
    CONTROLES.flatMap((controle) => (controle.entrees ? [[controle.id, controle.entrees]] : [])),
  ),
  knip: /\.(ts|tsx|js|jsx|mjs|cjs|json)$/,
  'perf-suite':
    /^(src\/|public\/|package\.json$|pnpm-lock\.yaml$|next\.config\.|tests\/(run\.mjs$|performance|support\/))/,
  'perf-base': /^src\//,
  'perf-site': /^(mobile\/|packages\/|src\/site\/|package\.json$|pnpm-lock\.yaml$)/,
}

/** Read by every step, whatever its files: the audits' own code and the site's steps. */
const AUDITS_CODE = /^(scripts\/(qualite|audit)\/|audits\.site\.json$)/

/**
 * The fingerprint of what a step reads: its files at HEAD (the lines of `git ls-tree -r HEAD`
 * that TOOL_FILES names for it, every line for a tool that reads everything), the audits' own code,
 * its command and anything else it is given (`extra`: the previous report's measure it compares
 * with). A result measured under the same fingerprint is still true. Pure: tested.
 * @param {{ outil: string, command: string[], tree: string[], extra?: string }} step
 * @returns {string}
 */
export function fingerprint({ outil, command, tree, extra = '' }) {
  const files = TOOL_FILES[outil]
  const read = tree.filter((line) => {
    const path = line.slice(line.indexOf('\t') + 1)
    return !files || files.test(path) || AUDITS_CODE.test(path)
  })
  return createHash('sha256').update(JSON.stringify({ outil, command, read, extra })).digest('hex')
}

/** Where the results are kept, one file per step and fingerprint (AUDITS_CACHE to move it). */
const keptHome = () => process.env['AUDITS_CACHE'] || join(homedir(), '.cache', 'audits')

/**
 * Every step of a run, in order (steps, then heavySteps): what main runs, and what `pnpm release`
 * asks the registry for. `previous`: the report before, whose access and tool measures two steps
 * compare with (written by main into `measures` before they run).
 * @param {{ measures: string, previous: any, avec: string[], url?: string,
 *   site: { nom: string, commande: string[] }[], siteAudit: boolean }} plan
 */
export function plannedSteps({ measures, previous, avec, url, site, siteAudit }) {
  const access = previous?.resultats?.find((/** @type {any} */ r) => r.outil === 'acces')?.mesure
  const tools = previous?.resultats?.find(
    (/** @type {any} */ r) => r.outil === 'inventaire',
  )?.mesure
  return [
    ...steps({
      url,
      measures,
      previous: access ? join(measures, 'acces-avant.json') : undefined,
      inventory: tools ? join(measures, 'inventaire-avant.json') : undefined,
      site,
    }),
    ...heavySteps({ avec, perf: join(measures, 'perf'), siteAudit }),
  ]
}

/**
 * The fingerprint of a planned step (null when skipped, or without a tree): its command with the
 * run's own folders named the same every time, and the previous measure it compares with.
 * @param {{ outil: string, commande?: string[], saute?: string }} step
 * @param {{ measures: string, tree: string[] | null, previous: any }} run
 * @returns {string | null}
 */
export function stepKey(step, { measures, tree, previous }) {
  if (!tree || step.saute) return null
  const command = (step.commande ?? []).map((word) =>
    word.replaceAll(measures, '<mesures>').replaceAll(here, '<outils>'),
  )
  const compared = ['acces', 'inventaire'].includes(step.outil)
    ? previous?.resultats?.find((/** @type {any} */ r) => r.outil === step.outil)?.mesure
    : null
  return fingerprint({
    outil: step.outil,
    command,
    tree,
    extra: compared ? JSON.stringify(compared) : '',
  })
}

/**
 * The lines of `git ls-tree -r <commit>` the fingerprints read: every file but the reports.
 * @param {string} listing @param {string} reports the reports' folder, when inside the repository
 */
export const treeLines = (listing, reports) =>
  listing
    .split('\n')
    .filter((line) => line && !line.slice(line.indexOf('\t') + 1).startsWith(`${reports}/`))

/**
 * Where the reports are written and read: `--rapports`, else the site's `rapports`
 * (audits.site.json), read from the repository's main checkout, `<slug>` replaced by the site's
 * slug (site.config.json: a site may keep them beside its code, in a repository named after it,
 * never written in the kit nor in a setting; repasse des outils, morceau 2, 14 December 2026),
 * else REPORTS.
 * @param {string | undefined} given `--rapports` @param {any} config audits.site.json
 * @param {string} mainCheckout the main checkout's folder @param {string} [slug] the site's
 */
export const reportsFolder = (given, config, mainCheckout, slug = '') =>
  given ??
  (config?.rapports
    ? resolve(mainCheckout, String(config.rapports).replaceAll('<slug>', slug))
    : REPORTS)

/** The site's slug (site.config.json), empty without it. @param {string} [root] */
export const siteSlug = (root = '.') => {
  const file = join(root, 'site.config.json')
  return existsSync(file) ? String(JSON.parse(readFileSync(file, 'utf8')).slug ?? '') : ''
}

/**
 * The measures that need more than the code, each either a command (asked with `--avec`) or
 * skipped with how to run it. Pure: tested.
 * @param {{ avec: string[], perf: string, siteAudit: boolean }} plan
 * @returns {{ nom: string, outil: string, commande?: string[], env?: Record<string, string>, saute?: string }[]}
 */
export function heavySteps({ avec, perf, siteAudit }) {
  const wanted = (name) => avec.includes(name) || avec.includes('tout')
  const how = (name) => `pnpm audits --avec ${name}`
  return [
    {
      nom: 'Suite : requêtes, Lighthouse et paquet web',
      outil: 'perf-suite',
      ...(wanted('suite')
        ? {
            commande: ['node', 'tests/run.mjs', '--group=database,web,performance'],
            env: { AUDIT_MESURES: perf },
          }
        : { saute: `demande Docker et la place lourde de la machine : ${how('suite')}` }),
    },
    {
      nom: 'Base de développement',
      outil: 'perf-base',
      ...(wanted('base')
        ? { commande: ['node', 'scripts/audit/database.mjs', '--sortie', join(perf, 'base.json')] }
        : { saute: `demande la base locale (pnpm db:start) : ${how('base')}` }),
    },
    ...(siteAudit
      ? [
          {
            nom: 'Mesures du site',
            outil: 'perf-site',
            ...(wanted('site')
              ? { commande: ['node', SITE_AUDIT, '--dossier', perf] }
              : {
                  saute: `demande ce que ${SITE_AUDIT} mesure (un émulateur, un build…) : ${how('site')}`,
                }),
          },
        ]
      : []),
  ]
}

/**
 * The commit the previous release went out from: the previous report's, else the last merge of a
 * release/… branch, else none.
 * @param {{ commit?: string } | null} previous
 * @param {(args: string[]) => string} git
 */
export function releaseBase(previous, git) {
  if (previous?.commit) return previous.commit
  return git(['log', '--merges', '--grep=release/', '-1', '--format=%H']).trim() || null
}

/**
 * The files changed since a commit, by area (the first folder, two for src/modules and mobile).
 * @param {string[]} files
 * @returns {[string, string[]][]}
 */
export function byArea(files) {
  /** @type {Map<string, string[]>} */
  const areas = new Map()
  for (const file of files) {
    const parts = file.split('/')
    const area =
      ['src', 'mobile', 'packages'].includes(parts[0] ?? '') && parts.length > 2
        ? parts.slice(0, parts[1] === 'modules' || parts[1] === 'src' ? 3 : 2).join('/')
        : parts.length > 1
          ? parts[0]
          : '.'
    areas.set(area, [...(areas.get(area) ?? []), file])
  }
  return [...areas].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
}

/**
 * Each tool's figures beside the previous report's.
 * @param {Record<string, number>} now @param {Record<string, number> | undefined} before
 */
export const moved = (now, before) =>
  Object.entries(now)
    .filter(
      ([key, value]) =>
        typeof value === 'number' && before?.[key] !== undefined && before[key] !== value,
    )
    .map(([key, value]) => `${key} ${String(before?.[key])} → ${String(value)}`)

/**
 * The report, in Markdown.
 * @param {{ date: string, commit: string, base: string | null, results: { nom: string, outil: string, ok: boolean, code: number, mesure: any, sortie: string, saute?: string, repris?: boolean }[], changed: string[], perf?: import('../audit/measures.mjs').Report | null, perfErrors?: string[], reprise?: { rejoues: string[] } }} report
 * @param {any} previous
 */
export function render(report, previous) {
  const before = new Map((previous?.resultats ?? []).map((r) => [r.outil, r]))
  const skipped = report.results.filter((r) => r.saute)
  const failed = report.results.filter((r) => !r.ok && !r.saute)
  const lines = [
    `# Outils de qualité, ${report.date}`,
    '',
    `Commit \`${report.commit.slice(0, 7)}\`${previous ? `, comparé au rapport du ${previous.date} (\`${String(previous.commit).slice(0, 7)}\`)` : ', premier rapport'}. Écrit par \`pnpm audits\` : des chiffres, aucun jugement. Les audits de la release lisent ce rapport et les fichiers changés, pas tout le code.`,
    '',
    ...(report.reprise
      ? [
          `Repris par empreinte : ${report.reprise.rejoues.length ? `rejoués, ${report.reprise.rejoues.join(', ')}` : 'aucun outil rejoué'} ; les autres gardent leurs chiffres, mesurés sur les mêmes fichiers.`,
          '',
        ]
      : []),
    '## À traiter d’abord',
    '',
    ...(failed.length || graveFindings(report.perf).length
      ? [
          ...failed.map(
            (r) =>
              `- **${r.nom}** : ${r.code === 2 ? 'outil absent ou en échec' : 'constats bloquants'}${r.mesure ? '' : ` — ${r.sortie.split('\n').filter(Boolean).slice(-1)[0] ?? ''}`}`,
          ),
          // A grave finding of the measures is as blocking as a tool in failure.
          ...graveFindings(report.perf).map(({ title, text }) => `- **${title}** : ${text}`),
        ]
      : ['- Rien de bloquant.']),
    '',
    ...(skipped.length
      ? ['## Sautés', '', ...skipped.map((r) => `- **${r.nom}** : ${String(r.saute)}`), '']
      : []),
    '## Chiffres',
    '',
    '| Outil | État | Chiffres | Depuis le rapport précédent |',
    '| --- | --- | --- | --- |',
    ...report.results
      .filter((r) => !r.saute)
      .map((r) => {
        const figures = r.mesure?.chiffres ?? {}
        const delta = moved(figures, before.get(r.outil)?.mesure?.chiffres)
        return `| ${r.nom} | ${r.ok ? 'ok' : r.code === 2 ? 'non mesuré' : 'à traiter'} | ${
          Object.entries(figures)
            .map(([k, v]) => `${k} ${String(v)}`)
            .join(', ') || '—'
        } | ${delta.join(', ') || (before.has(r.outil) ? 'inchangé' : '—')} |`
      }),
    '',
  ]
  for (const r of report.results) {
    if (r.saute) continue
    const found = r.mesure?.constats ?? []
    if (!found.length && r.ok && !r.mesure?.tableau) continue
    lines.push(`## ${r.nom}`, '')
    for (const note of r.mesure?.notes ?? []) lines.push(`> ${note}`, '')
    if (r.mesure?.nouveautes?.length)
      lines.push(
        'Nouveau ou modifié depuis le rapport précédent :',
        '',
        ...r.mesure.nouveautes.map(
          (e) =>
            `- ${e.changement} : ${e.route ?? `collection ${e.collection}`} (${e.controle ?? JSON.stringify(e.acces ?? '')})`,
        ),
        '',
      )
    if (found.length)
      lines.push(
        ...found.slice(0, 25).map(
          (f) =>
            `- ${Object.values(f)
              .filter((v) => typeof v !== 'object')
              .join(' · ')}`,
        ),
        ...(found.length > 25 ? [`- … et ${found.length - 25} autres (dans le .json)`] : []),
        '',
      )
    else if (!r.mesure?.tableau)
      lines.push('```', r.sortie.trim().split('\n').slice(-15).join('\n'), '```', '')
    // A tool's whole table (the tool counter), folded: long, read when needed.
    if (r.mesure?.tableau)
      lines.push(
        '<details><summary>Tout le tableau</summary>',
        '',
        `| ${r.mesure.tableau.colonnes.join(' | ')} |`,
        `| ${r.mesure.tableau.colonnes.map(() => '---').join(' | ')} |`,
        ...r.mesure.tableau.lignes.map(
          (row) => `| ${row.map((cell) => String(cell).replaceAll('|', '\\|')).join(' | ')} |`,
        ),
        '',
        '</details>',
        '',
      )
  }
  if (report.perf?.sources.length || report.perfErrors?.length) {
    // The performance measures, compared metric by metric (scripts/audit/measures.mjs), one level down.
    const perf = report.perf
      ? renderMeasures(report.perf, previous?.perf ?? null)
          .split('\n')
          .slice(1)
          .map((line) => (line.startsWith('#') ? `#${line}` : line))
      : []
    lines.push('## Performances (mesures)', '', ...perf)
    if (report.perfErrors?.length)
      lines.push('### Mesures refusées', '', ...report.perfErrors.map((e) => `- ${e}`), '')
  }
  lines.push(
    `## Fichiers changés depuis la release précédente${report.base ? ` (\`${report.base.slice(0, 7)}\`)` : ''}`,
    '',
  )
  if (!report.base) lines.push('Pas de release précédente trouvée : tout le code est nouveau.', '')
  else {
    lines.push(`${report.changed.length} fichier(s), par endroit :`, '')
    for (const [area, files] of byArea(report.changed))
      lines.push(
        `- **${area}** (${files.length}) : ${files
          .slice(0, 12)
          .map((f) => `\`${f}\``)
          .join(', ')}${files.length > 12 ? ', …' : ''}`,
      )
    lines.push('')
  }
  return `${lines.join('\n')}\n`
}

/**
 * The report's two files, already in the repository's format: `pnpm format:check` (Prettier)
 * passes on them as written. First release, 8 December 2026: JSON.stringify's arrays, one value
 * per line, failed the suite, which cost a full run more.
 * @param {string} reports the folder, relative to the repository's root (Prettier's options
 *   are those of the file's place)
 * @param {Parameters<typeof render>[0]} report
 * @param {any} previous the previous report, for the comparison
 * @returns {Promise<string[]>} the files written
 */
export async function writeReport(reports, report, previous) {
  const { date, commit, base, results, changed, perf, reprise } = report
  const texts = {
    [join(reports, `${date}.md`)]: render(report, previous),
    [join(reports, `${date}.json`)]:
      `${JSON.stringify({ date, commit, base, reprise, resultats: results.map((r) => ({ ...r, sortie: undefined })), changes: changed, perf }, null, 2)}\n`,
  }
  for (const [file, text] of Object.entries(texts)) writeFileSync(file, await formatted(file, text))
  return Object.keys(texts)
}

/**
 * A text as Prettier writes it at that place, with the repository's options; unchanged when the
 * site has no Prettier.
 * @param {string} file @param {string} text
 */
export async function formatted(file, text) {
  /** @type {typeof import('prettier') | null} */
  const prettier = await import('prettier').catch(() => null)
  if (!prettier) return text
  const options = (await prettier.resolveConfig(file)) ?? {}
  return prettier.format(text, { ...options, filepath: file })
}

// The command line, run by the proofs in a child process.
/* node:coverage disable */
async function main(argv) {
  enterRoot(argv)
  const date = option(argv, '--date') ?? parisDay(new Date())
  const avec = (option(argv, '--avec') ?? '').split(',').filter(Boolean)
  for (const name of avec)
    if (![...HEAVY, 'tout'].includes(name))
      throw new Error(`--avec ${name} : attendu ${[...HEAVY, 'tout'].join(', ')}.`)
  const git = (args) =>
    spawnSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).stdout ?? ''
  const config = existsSync(SITE_STEPS) ? JSON.parse(readFileSync(SITE_STEPS, 'utf8')) : {}
  const reports = reportsFolder(
    option(argv, '--rapports'),
    config,
    dirname(git(['rev-parse', '--path-format=absolute', '--git-common-dir']).trim()),
    siteSlug(),
  )
  mkdirSync(reports, { recursive: true })
  const previousFile = readdirSync(reports)
    .filter((name) => /^\d{4}-\d{2}-\d{2}\.json$/.test(name) && name < `${date}.json`)
    .sort()
    .at(-1)
  const previous = previousFile
    ? JSON.parse(readFileSync(join(reports, previousFile), 'utf8'))
    : null
  const head = git(['rev-parse', 'HEAD']).trim()
  const complet = argv.includes('--complet')
  // The fingerprints read HEAD: a folder with changes keeps nothing and takes nothing.
  const clean = git(['status', '--porcelain', '--', '.', `:(exclude)${reports}`]).trim() === ''
  const tree = clean ? treeLines(git(['ls-tree', '-r', 'HEAD']), reports) : null
  if (!clean)
    console.log('Dossier modifié : aucun résultat repris ni gardé (les empreintes lisent HEAD).')
  const kept = keptHome()
  const measures = mkdtempSync(join(tmpdir(), 'audits-'))
  try {
    const before = previous?.resultats?.find((r) => r.outil === 'acces')?.mesure
    if (before) writeFileSync(join(measures, 'acces-avant.json'), JSON.stringify(before))
    const tools = previous?.resultats?.find((r) => r.outil === 'inventaire')?.mesure
    if (tools) writeFileSync(join(measures, 'inventaire-avant.json'), JSON.stringify(tools))
    const perf = join(measures, 'perf')
    mkdirSync(perf)
    const site = config.etapes ?? []
    const results = []
    for (const step of plannedSteps({
      measures,
      previous,
      avec,
      url: option(argv, '--url'),
      site,
      siteAudit: existsSync(SITE_AUDIT),
    })) {
      if ('saute' in step && step.saute) {
        console.log(`– ${step.nom} : sauté (${step.saute})`)
        results.push({
          nom: step.nom,
          outil: step.outil,
          ok: true,
          code: 0,
          mesure: null,
          sortie: '',
          saute: step.saute,
        })
        continue
      }
      const key = stepKey(step, { measures, tree, previous })
      const keptFile = key ? join(kept, `${step.outil}-${key.slice(0, 32)}.json`) : null
      if (keptFile && !complet && existsSync(keptFile)) {
        const earlier = JSON.parse(readFileSync(keptFile, 'utf8'))
        for (const measured of earlier.perf ?? [])
          writeFileSync(join(perf, measured.name), measured.content)
        console.log(`= ${step.nom} : repris (mêmes fichiers lus, même commande)`)
        results.push({ ...earlier.result, nom: step.nom, sortie: '', repris: true })
        continue
      }
      console.log(`▸ ${step.nom}`)
      const perfBefore = new Set(readdirSync(perf))
      const [program = 'node', ...args] = step.commande ?? []
      const done = spawnSync(program, args, {
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024,
        env: { ...process.env, ...('env' in step ? step.env : {}) },
      })
      const file = join(measures, `${step.outil}.json`)
      const mesure = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null
      // The measure files this step wrote: a grave finding there fails the step, kept and noted
      // as such (an export without its JavaScript is not a measure: 13 December 2026).
      const written = readdirSync(perf)
        .filter((name) => !perfBefore.has(name))
        .map((name) => ({ name, content: readFileSync(join(perf, name), 'utf8') }))
      const grave = graveFindings(collect(written, { date, commit: head }).report).length > 0
      const result = {
        nom: step.nom,
        outil: step.outil,
        ok: done.status === 0 && !grave,
        code: done.status === 0 && grave ? 1 : (done.status ?? 2),
        mesure,
        sortie: `${done.stdout}${done.stderr}`.slice(-4000),
      }
      results.push(result)
      if (!keptFile || !key) continue
      // Kept with the measure files the step wrote for the performance part, and noted.
      mkdirSync(kept, { recursive: true })
      writeFileSync(
        keptFile,
        JSON.stringify({
          result: { ...result, sortie: '' },
          perf: written,
        }),
      )
      appendEntries(historyFile(), [
        { kind: 'controle', outil: step.outil, empreinte: key, ok: result.ok, commit: head },
      ])
    }
    const commit = head
    const base = releaseBase(previous, git)
    const changed = base
      ? git(['diff', '--name-only', `${base}..HEAD`])
          .split('\n')
          .filter(Boolean)
      : []
    const perfFiles = readdirSync(perf)
      .filter((name) => name.endsWith('.json'))
      .map((name) => ({ name, content: readFileSync(join(perf, name), 'utf8') }))
    const measured = collect(perfFiles, { date, commit })
    const { report: perfReport, errors: perfErrors } = measured
    const reprise = results.some((r) => r.repris)
      ? { rejoues: results.filter((r) => !r.repris && !r.saute).map((r) => r.outil) }
      : undefined
    const report = { date, commit, base, results, changed, perf: perfReport, perfErrors, reprise }
    await writeReport(reports, report, previous)
    const failed = results.filter((r) => !r.ok)
    console.log(
      `\nRapport : ${join(reports, `${date}.md`)} (${results.length} étapes, ${failed.length} à traiter${failed.length ? ` : ${failed.map((r) => r.nom).join(', ')}` : ''}${perfErrors.length ? `, ${String(perfErrors.length)} mesure(s) refusée(s)` : ''}).`,
    )
    const left = results.filter((r) => r.saute)
    if (left.length)
      console.log(
        `Sautés : ${left.map((r) => r.outil.replace('perf-', '')).join(', ')} (pnpm audits --avec ${left.map((r) => r.outil.replace('perf-', '')).join(',')}).`,
      )
    return failed.length || perfErrors.length || graveFindings(perfReport).length ? 1 : 0
  } finally {
    rmSync(measures, { recursive: true, force: true })
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  process.exit(await main(process.argv.slice(2)))
/* node:coverage enable */
