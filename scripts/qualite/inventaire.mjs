#!/usr/bin/env node
/**
 * The tool counter (pnpm audits, nœud menage-des-outils). Règle du porteur, 6 décembre 2026 :
 * « il va falloir qu'on se limite dans le nombre d'outils… pas 40 outils pour faire 40 trucs ».
 * It does without AI what the weekly tools review did by hand:
 *
 *   node scripts/qualite/inventaire.mjs [--avant <previous inventaire.json>] [--racine <dossier>]
 *                                       [--json <fichier>]
 *
 * Counted: every `pnpm` command (the root package.json and each workspace package, mobile/…),
 * every script file (scripts/, <workspace>/scripts/, .github/scripts/; not the tests nor the
 * .d.mts), every step of the pre-lot (CHECKS of scripts/prelot.mjs), of the suite (each stage() of
 * tests/run.mjs) and of the CI (each job of .github/workflows). For each: who calls it (pre-lot,
 * test, release, audits, CI, a skill, another command, another script), and the date of its last
 * change (git), and for a step of the pre-lot the last day it stopped a branch (« dernier rouge »,
 * from the machine's one place of results, `kind: 'etape'`; repasse des outils, morceau 1,
 * 14 December 2026). Then what moved since the previous report (tools added and removed), and every
 * `pnpm x` a skill or an agents' file cites that no longer exists: that one fails, so a removal
 * never leaves a skill pointing at nothing.
 *
 * The site may add, in audits.site.json: { "inventaire": { "base": { "date", "total" } } }, the
 * count of a review made by hand before this counter, compared until a first report exists.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { historyFile, readEntries } from '../instables.mjs'
import { enterRoot, option, writeMeasure } from './outils.mjs'

/** The callers that count, by kind: files matched by these patterns (git paths). */
export const CALLERS = [
  { kind: 'prelot', pattern: /^scripts\/prelot\.mjs$/ },
  { kind: 'test', pattern: /^tests\/run\.mjs$/ },
  { kind: 'release', pattern: /^scripts\/release\.mjs$/ },
  { kind: 'audits', pattern: /^(scripts\/qualite\/audits\.mjs|audits\.site\.json)$/ },
  { kind: 'CI', pattern: /^\.github\/(workflows|actions)\// },
  { kind: 'skill', pattern: /^(\.claude\/skills\/.+\.md|AGENTS\.md|CLAUDE\.md)$/ },
  { kind: 'déploiement', pattern: /^(Dockerfile|docker-compose[^/]*\.ya?ml|deploy\/.+)$/ },
  { kind: 'documentation', pattern: /^[^/]+\.md$/ },
]
/** The callers of the citations check: agents' files and skills (the documentation is not read by agents first). */
const SKILLS = /^(\.claude\/skills\/.+\.md|AGENTS\.md|CLAUDE\.md)$/
/** pnpm's own commands: a skill citing them cites nothing of the site. */
export const PNPM_BUILTINS = new Set(
  'add audit dedupe dlx env exec fetch import i install install-test init link list ls outdated pack prune publish rebuild remove rm root run setup store test update up why config create licenses patch patch-commit approve-builds -C --dir --filter -r -w'.split(
    ' ',
  ),
)
const SCRIPT = /\.(mjs|cjs|js|ts|sh|py|rb)$/
const NOT_A_TOOL = /(\.d\.mts|\.test\.[cm]?[jt]s|\.spec\.[jt]s)$/

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * A pattern for « pnpm <name> » in a shell line or a JS array (['pnpm', 'name']), with the
 * workspace folder when the command is not the root's (`pnpm --dir mobile name`).
 * @param {string} name @param {string} dir '.' for the root
 */
export function commandPattern(name, dir) {
  const gap = `(?:['"],\\s*\\[?\\s*['"]|\\s+)`
  const where = dir === '.' ? '' : `(?:--dir|-C|--filter)${gap}\\.?\\/?${escape(dir)}${gap}`
  return new RegExp(`pnpm${gap}${where}(?:run${gap})?${escape(name)}(?![\\w:-])`)
}

/**
 * The tools of a repository and who calls each. Pure: the files come in as text.
 * @param {{
 *   packages: { dir: string, scripts: Record<string, string> }[],
 *   files: { path: string, text: string }[],
 *   prelot?: string[],
 *   importers?: { path: string, text: string }[],
 * }} repo `files`: every text file that may call a tool (scripts, workflows, skills, tests/run.mjs);
 *   `importers`: the other code files (tests, configurations), which count only when they import a
 *   script that nothing else calls (a library of the tests is not idle: tâche T, 10 December 2026)
 * @returns {{ type: 'commande' | 'script' | 'étape', nom: string, fichier: string, appels: string[] }[]}
 */
export function inventory({ packages, files, prelot = [], importers = [] }) {
  const folders = [
    'scripts/',
    '.github/scripts/',
    ...packages.filter((p) => p.dir !== '.').map((p) => `${p.dir}/scripts/`),
  ]
  const kindOf = (path) => CALLERS.find((caller) => caller.pattern.test(path))?.kind
  const tools = []
  for (const { dir, scripts } of packages)
    for (const name of Object.keys(scripts)) {
      const pattern = commandPattern(name, dir)
      const inside = new RegExp(`pnpm\\s+(?:run\\s+)?${escape(name)}(?![\\w:-])`)
      const appels = new Set()
      for (const file of files) {
        const own = dir !== '.' && file.path.startsWith(`${dir}/`)
        if (!(pattern.test(file.text) || (own && inside.test(file.text)))) continue
        appels.add(kindOf(file.path) ?? `script ${file.path}`)
      }
      for (const [other, command] of Object.entries(scripts))
        if (other !== name && inside.test(command)) appels.add(`pnpm ${other}`)
      tools.push({
        type: /** @type {const} */ ('commande'),
        nom: dir === '.' ? `pnpm ${name}` : `pnpm --dir ${dir} ${name}`,
        fichier: dir === '.' ? 'package.json' : `${dir}/package.json`,
        appels: [...appels].sort(),
      })
    }
  const scripts = files
    .map((file) => file.path)
    .filter(
      (path) =>
        SCRIPT.test(path) &&
        !NOT_A_TOOL.test(path) &&
        folders.some((folder) => path.startsWith(folder)),
    )
  for (const path of scripts) {
    const appels = new Set()
    const name = basename(path)
    const pathPattern = new RegExp(`(^|[^\\w/.-])${escape(path)}(?![\\w])`)
    // pnpm audits names its tools by their short name: tool('…', 'images') is scripts/qualite/images.mjs.
    const audited = path.match(/^scripts\/qualite\/([\w-]+)\.mjs$/)?.[1]
    if (
      audited &&
      files.some(
        (file) =>
          file.path === 'scripts/qualite/audits.mjs' &&
          new RegExp(`tool\\([^)]*?,\\s*'${escape(audited)}'`).test(file.text),
      )
    )
      appels.add('audits')
    const relativePattern = new RegExp(`['"\`]\\.{1,2}/[^'"\`]*${escape(name)}['"\`]`)
    for (const file of files) {
      if (file.path === path) continue
      const named = pathPattern.test(file.text)
      // A relative import names the file from its own folder (./x.mjs, ../machine/x.mjs).
      const imported =
        relativePattern.test(file.text) &&
        [...file.text.matchAll(new RegExp(relativePattern, 'g'))].some(
          (match) =>
            join(dirname(file.path), match[0].slice(1, -1)) === path ||
            join(dirname(file.path), match[0].slice(1, -1)).replace(/\.ts$/, '.mjs') === path,
        )
      if (!named && !imported) continue
      const kind = kindOf(file.path)
      appels.add(kind ?? (imported ? `importé par ${file.path}` : `script ${file.path}`))
    }
    if (!appels.size)
      for (const file of importers)
        for (const match of file.text.matchAll(new RegExp(relativePattern, 'g')))
          if (join(dirname(file.path), match[0].slice(1, -1)) === path)
            appels.add(`importé par ${file.path}`)
    for (const { dir, scripts: commands } of packages)
      for (const [command, line] of Object.entries(commands)) {
        const local =
          dir === '.' ? path : path.startsWith(`${dir}/`) ? path.slice(dir.length + 1) : null
        if (local && new RegExp(`(^|[\\s'"])\\.?/?${escape(local)}(?![\\w])`).test(line))
          appels.add(dir === '.' ? `pnpm ${command}` : `pnpm --dir ${dir} ${command}`)
      }
    tools.push({
      type: /** @type {const} */ ('script'),
      nom: path,
      fichier: path,
      appels: [...appels].sort(),
    })
  }
  for (const name of prelot)
    tools.push({
      type: /** @type {const} */ ('étape'),
      nom: `prelot : ${name}`,
      fichier: 'scripts/prelot.mjs',
      appels: ['prelot'],
    })
  const run = files.find((file) => file.path === 'tests/run.mjs')
  for (const name of run ? suiteStages(run.text) : [])
    tools.push({
      type: /** @type {const} */ ('étape'),
      nom: `test : ${name}`,
      fichier: 'tests/run.mjs',
      appels: ['test'],
    })
  for (const file of files.filter((f) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(f.path)))
    for (const job of workflowJobs(file.text))
      tools.push({
        type: /** @type {const} */ ('étape'),
        nom: `CI : ${basename(file.path)} ${job}`,
        fichier: file.path,
        appels: ['CI'],
      })
  return tools
}

/**
 * The last day each step was red, by the tool's name (`prelot : <step>`), from the results'
 * `kind: 'etape'` lines (scripts/prelot.mjs writes them): what « has it caught anything this
 * month? » reads. Days in Paris.
 * @param {Record<string, any>[]} entries the machine's one place of results
 * @returns {Record<string, string>}
 */
export function lastReds(entries) {
  /** @type {Record<string, string>} */
  const reds = {}
  for (const entry of entries) {
    if (entry.kind !== 'etape' || entry.ok !== false || typeof entry.name !== 'string') continue
    const day = new Date(String(entry.at)).toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' })
    if (day === 'Invalid Date') continue
    const name = `${String(entry.source ?? 'prelot')} : ${entry.name}`
    if (!reds[name] || reds[name] < day) reds[name] = day
  }
  return reds
}

/**
 * The stages of tests/run.mjs: each `stage(group, 'name', …)` call, its name as written.
 * @param {string} text
 */
export function suiteStages(text) {
  const names = []
  const call =
    /\bstage\(\s*(?:\[[^\]]*\]|'[^']*')\s*,\s*(?:'((?:[^'\\]|\\.)*)'|`([^`]*)`|"([^"]*)")/g
  for (const match of text.matchAll(call)) names.push(match[1] ?? match[2] ?? match[3] ?? '')
  return names
}

/**
 * The jobs of a workflow: the keys right under `jobs:`, by indentation (no YAML library).
 * @param {string} text
 */
export function workflowJobs(text) {
  const lines = text.split('\n')
  const start = lines.findIndex((line) => /^jobs:\s*$/.test(line))
  if (start < 0) return []
  const jobs = []
  let indent = null
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line)) break
    const match = /^(\s+)([\w-]+):\s*(#.*)?$/.exec(line)
    if (!match?.[1] || !match[2]) continue
    indent ??= match[1].length
    if (match[1].length === indent) jobs.push(match[2])
  }
  return jobs
}

/**
 * Every `pnpm <name>` an agents' file or a skill cites that the root package.json does not have.
 * @param {{ path: string, text: string }[]} files @param {Record<string, string>} scripts
 * @param {{ dir: string, scripts: Record<string, string> }[]} [workspaces]
 */
export function brokenCitations(files, scripts, workspaces = []) {
  const found = []
  for (const file of files.filter((f) => SKILLS.test(f.path))) {
    for (const match of file.text.matchAll(/```[\s\S]*?```|`[^`\n]*`/g)) {
      for (const cited of match[0].matchAll(
        /\bpnpm\s+(?:(?:--dir|-C)\s+(\S+)\s+)?(?:run\s+)?([a-z][\w:-]*)/g,
      )) {
        const [, dir, name = ''] = cited
        if (PNPM_BUILTINS.has(name)) continue
        const own = dir
          ? workspaces.find((w) => w.dir === dir.replace(/^\.\//, '').replace(/\/$/, ''))?.scripts
          : scripts
        if (dir && !own) continue
        if (own && !(name in own))
          found.push({ fichier: file.path, citation: `pnpm ${dir ? `--dir ${dir} ` : ''}${name}` })
      }
    }
  }
  return found.filter(
    (entry, index) =>
      found.findIndex(
        (other) => other.fichier === entry.fichier && other.citation === entry.citation,
      ) === index,
  )
}

/**
 * The measure for pnpm audits: the counts, the tools nobody calls, the broken citations, what
 * moved since the previous report (or since the base the site gives).
 * @param {ReturnType<typeof inventory>} tools
 * @param {{ dates?: Record<string, string>, // by tool name (a command's line) or by file
 *   broken?: { fichier: string, citation: string }[],
 *   before?: { inventaire?: { nom: string }[] } | null, base?: { date: string, total: number } | null,
 *   reds?: Record<string, string> }} [context] `reds`: the last red day by tool name (lastReds)
 */
export function inventoryMeasure(
  tools,
  { dates = {}, broken = [], before = null, base = null, reds = {} } = {},
) {
  const count = (type) => tools.filter((tool) => tool.type === type).length
  /** A command's own line date, else its file's. */
  const dateOf = (tool) => dates[tool.nom] ?? dates[tool.fichier] ?? '?'
  const idle = tools.filter((tool) => tool.appels.length === 0)
  const previous = new Set((before?.inventaire ?? []).map((tool) => tool.nom))
  const names = new Set(tools.map((tool) => tool.nom))
  const added = before ? tools.filter((tool) => !previous.has(tool.nom)).map((t) => t.nom) : []
  const removed = before ? [...previous].filter((name) => !names.has(name)) : []
  const chiffres = {
    commandes: count('commande'),
    scripts: count('script'),
    etapes: count('étape'),
    total: tools.length,
    sans_appel: idle.length,
    citations_cassees: broken.length,
  }
  const notes = []
  if (!before && base)
    notes.push(
      `Base du ${base.date} (compte fait à la main) : ${String(base.total)} outils, ${tools.length - base.total >= 0 ? '+' : ''}${String(tools.length - base.total)} depuis.`,
    )
  if (added.length) notes.push(`Nouveaux depuis le rapport précédent : ${added.join(', ')}.`)
  if (removed.length) notes.push(`Retirés depuis le rapport précédent : ${removed.join(', ')}.`)
  return {
    outil: 'inventaire',
    ok: broken.length === 0,
    chiffres,
    constats: [
      ...broken.map((entry) => ({
        constat: 'citation d’une commande qui n’existe pas',
        fichier: entry.fichier,
        citation: entry.citation,
      })),
      ...idle.map((tool) => ({
        constat: 'appelé par rien',
        type: tool.type,
        nom: tool.nom,
        modifie: dateOf(tool),
      })),
    ],
    notes,
    inventaire: tools.map((tool) => ({
      ...tool,
      modifie: dateOf(tool),
      ...(reds[tool.nom] ? { dernier_rouge: reds[tool.nom] } : {}),
    })),
    tableau: {
      colonnes: ['Type', 'Outil', 'Appelé par', 'Dernier changement', 'Dernier rouge'],
      lignes: tools.map((tool) => [
        tool.type,
        `\`${tool.nom}\``,
        tool.appels.join(', ') || '**rien**',
        dateOf(tool),
        reds[tool.nom] ??
          (tool.type === 'étape' && tool.appels.includes('prelot') ? 'aucun noté' : '—'),
      ]),
    },
  }
}

// The command line, run by the audits in a child process.
/* node:coverage disable */
async function main(argv) {
  enterRoot(argv)
  const git = (args) =>
    spawnSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).stdout ?? ''
  const tracked = git(['ls-files']).split('\n').filter(Boolean)
  const manifests = tracked.filter(
    (path) =>
      /(^|\/)package\.json$/.test(path) &&
      !path.includes('node_modules') &&
      path.split('/').length <= 2,
  )
  const packages = manifests.map((path) => ({
    dir: dirname(path),
    scripts: JSON.parse(readFileSync(path, 'utf8')).scripts ?? {},
  }))
  const readable = tracked.filter(
    (path) =>
      existsSync(path) &&
      (SCRIPT.test(path) || /(\.(ya?ml|md|json)|Dockerfile)$/.test(path)) &&
      (/^(scripts|\.github|\.claude\/skills|deploy|[^/]+\/scripts)\//.test(path) ||
        /^([^/]+\.md|Dockerfile|docker-compose[^/]*\.ya?ml)$/.test(path) ||
        ['tests/run.mjs', 'audits.site.json'].includes(path)),
  )
  const files = readable.map((path) => ({ path, text: readFileSync(path, 'utf8') }))
  // The rest of the code (tests, configurations, the site and the app): only to see a script they
  // import (inventory's `importers`).
  const known = new Set(readable)
  const importers = tracked
    .filter((path) => !known.has(path) && SCRIPT.test(path) && existsSync(path))
    .map((path) => ({ path, text: readFileSync(path, 'utf8') }))
  let prelot = []
  if (existsSync('scripts/prelot.mjs'))
    try {
      const prelotModule = await import(
        pathToFileURL(join(process.cwd(), 'scripts/prelot.mjs')).href
      )
      prelot = (prelotModule.CHECKS ?? []).map((check) => String(check.name))
    } catch (error) {
      console.warn(
        `! Étapes du pré-lot non lues : ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  const tools = inventory({ packages, files, prelot, importers })
  const dates = {}
  for (const file of new Set(tools.map((tool) => tool.fichier)))
    dates[file] = git(['log', '-1', '--format=%cs', '--', file]).trim() || '?'
  // A command's own date: the last change of its line in its package.json.
  for (const tool of tools.filter((t) => t.type === 'commande')) {
    const name = tool.nom.split(' ').at(-1) ?? ''
    const date = git([
      'log',
      '-1',
      '--format=%cs',
      `-G"${escape(name)}":`,
      '--',
      tool.fichier,
    ]).trim()
    if (date) dates[tool.nom] = date
  }
  const root = packages.find((p) => p.dir === '.')?.scripts ?? {}
  const broken = brokenCitations(
    files,
    root,
    packages.filter((p) => p.dir !== '.'),
  )
  const avant = option(argv, '--avant')
  const before = avant && existsSync(avant) ? JSON.parse(readFileSync(avant, 'utf8')) : null
  const config = existsSync('audits.site.json')
    ? JSON.parse(readFileSync('audits.site.json', 'utf8'))
    : {}
  const measure = inventoryMeasure(tools, {
    dates,
    broken,
    before,
    base: config.inventaire?.base ?? null,
    reds: lastReds(readEntries(historyFile())),
  })
  writeMeasure(option(argv, '--json'), measure)
  const c = measure.chiffres
  console.log(
    `${String(c.total)} outils : ${String(c.commandes)} commandes, ${String(c.scripts)} scripts, ${String(c.etapes)} étapes ; ${String(c.sans_appel)} appelés par rien.`,
  )
  for (const note of measure.notes) console.log(note)
  for (const entry of broken)
    console.error(`✗ ${entry.fichier} cite \`${entry.citation}\`, qui n’existe pas.`)
  return measure.ok ? 0 : 1
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  process.exitCode = await main(process.argv.slice(2))
/* node:coverage enable */
