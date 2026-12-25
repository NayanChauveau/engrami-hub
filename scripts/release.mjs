#!/usr/bin/env node
/**
 * Opens a release: the local main pushed as `release/AAAA-MM-JJ`, and a pull request to main
 * (pnpm release [--pousser] [--depuis <ref>]).
 *
 * The conductor (repasse des outils, morceau 5, 14 December 2026), for a site that lists its
 * release's steps (audits.site.json, `release.etapes`; without them, nothing below changes):
 *   pnpm release --figer [--depuis main]   the commit frozen in the morning on a local
 *                                          `release/AAAA-MM-JJ` (nothing leaves); again after a fix
 *   pnpm release                           where it stands: each step, the time spent, what is left
 *   pnpm release --suivante                plays the next step, notes its result and length
 *   pnpm release --fait <étape>            a step done by hand (the reviews)
 *   pnpm release --pousser                 pushes the frozen commit, every step done for it
 * A step: { "nom", "commande", "preuve": "suite" | "audits" | "repetition" (read in the machine's
 * one place of results, never from the command's exit), "reserver": the command that asks the
 * machine for it at the release's rank, kept until the last such step ("rendre": the command that
 * gives it back, in `release`), "entrees": path prefixes whose change makes it play again after a
 * new freeze (none: it always plays again), "garder": true for a step of the morning never played
 * again that day (the reviews feed the fixes), "main": true for a step done by hand }. Its state
 * is in the git common folder (release.json): a step is resumed where it was, from any folder.
 * A step plays in a clean folder on the frozen branch: every request it makes to the machine's
 * gate is then the release's (a `release/*` branch goes first).
 *
 * Without --pousser, it only says what it would push (the commits that origin/main does not have
 * yet): nothing leaves the machine. With it, the branch is pushed and the pull request opened; the
 * CI checks it (ci.yml on pull_request) without deploying anything. Merging it deploys (deploy.yml,
 * then app.yml for the app): that step stays by hand, with the owner's go-ahead, once the CI is
 * green. Merged as is, its checks are not run again (ci.yml, `--tested`). Uses git and gh.
 *
 * Five settings of the site, in audits.site.json (without them, nothing changes):
 *   { "release": { "exigerSuite": true, "exigerAudits": true, "exigerRepetition": true, "surveiller": ["deploy.yml", "ci.yml"], "verifierProduction": true } }
 * - exigerSuite: --pousser refuses unless the full `pnpm test` passed here on that very commit, from
 *   a clean tree, or a targeted run that replayed what its files touch since a fully tested commit,
 *   or on one it differs from by the day's report only (scripts/moteur.mjs).
 *   The day's order: the full suite, then `pnpm audits`, then the report's commit, then the push.
 * - exigerAudits: --pousser refuses unless every step of `pnpm audits --avec tout` has a green
 *   result, in the machine's one place of results, under the fingerprint of the commit that leaves
 *   (scripts/qualite/audits.mjs, stepKey): the proof is the registry, never a report committed on
 *   top of the commit (repasse des outils, morceau 2, 14 December 2026; it was `exigerRapport`,
 *   which a correction of the day made to redo in full). The report itself goes where the site
 *   says (audits.site.json, `rapports`).
 * - exigerRepetition: --pousser refuses unless the Linux rehearsal (`pnpm test --comme-ci`,
 *   tests/support/comme-ci.mjs) passed every group of a pull request on the commit that leaves: a
 *   red the runners would see is seen here first (repasse des outils, morceau 4, 14 December 2026).
 * - surveiller: the last run of each workflow, before anything leaves: a failure, or a scheduled
 *   workflow that no longer runs (GitHub stopped starting its jobs from 4 December 2026), is seen
 *   at the release.
 * - verifierProduction: the production's /api/health (database connected) and its /fr and /en
 *   pages, checked from this machine, as monitor.yml does by hand (no minute of GitHub Actions; the
 *   constant watch is Grafana's, in infra-traefik). The production host is deploy/site_config.py's.
 * The last two only show what they see: they never stop the release.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { dirname, join } from 'node:path'
import {
  REPORTS,
  SITE_AUDIT,
  plannedSteps,
  reportsFolder,
  siteSlug,
  stepKey,
  treeLines,
} from './qualite/audits.mjs'
import { parisDay } from './qualite/outils.mjs'
import { historyFile, readEntries } from './instables.mjs'
import { apartFromSite, pushRefusal, readTested, testedRecord, workingState } from './moteur.mjs'
import { rehearsalRefusal } from '../tests/support/comme-ci.mjs'

/**
 * @typedef {{ nom: string, commande?: string, preuve?: 'suite' | 'audits' | 'repetition',
 *   reserver?: string, entrees?: string[], garder?: boolean, main?: boolean }} ReleaseStep
 * @typedef {{ ok: boolean, commit: string, debut: number, fin: number }} StepResult
 * @typedef {{ jour: string, branche: string, commit: string, figeA: number,
 *   figements: { commit: string, at: number }[], etapes: Record<string, StepResult>,
 *   durees: Record<string, number> }} ReleaseState
 *   `durees`: each step's length the last time it ran, kept from one release to the next.
 * @typedef {Partial<Record<'suite' | 'audits' | 'repetition', string | null>>} Proofs
 *   Each proof's refusal for the frozen commit (null: it holds).
 */

/** Where the release's state is kept: the git common folder, shared by every worktree. */
export const releaseStateFile = (commonDir) => join(commonDir, 'release.json')

/**
 * The commit frozen for the day's release, or moved forward after a fix. A step proved in the
 * registry is judged again on the new commit; a step played by hand or by its command is kept
 * when none of its inputs changed (`changed`, the files between the two commits), and plays
 * again otherwise. A new day starts a new release, the steps' lengths kept. Pure.
 * @param {ReleaseState | null} state @param {ReleaseStep[]} plan
 * @param {{ commit: string, day: string, branch: string, now: number, changed: string[] }} frozen
 * @returns {ReleaseState}
 */
export function freezeRelease(state, plan, { commit, day, branch, now, changed }) {
  if (!state || state.jour !== day)
    return {
      jour: day,
      branche: branch,
      commit,
      figeA: now,
      figements: [{ commit, at: now }],
      etapes: {},
      durees: state?.durees ?? {},
    }
  if (state.commit === commit) return state
  const touched = (step) =>
    !step.entrees?.length ||
    changed.some((file) => step.entrees?.some((prefix) => file.startsWith(prefix)))
  // A kept step holds for the new commit: nothing it reads changed.
  const etapes = Object.fromEntries(
    Object.entries(state.etapes).flatMap(([nom, result]) => {
      const step = plan.find((entry) => entry.nom === nom)
      return step && !step.preuve && (step.garder || !touched(step))
        ? [[nom, { ...result, commit }]]
        : []
    }),
  )
  return { ...state, commit, figements: [...state.figements, { commit, at: now }], etapes }
}

/**
 * Where a step stands for the frozen commit: done, red, or to do. A proved step is read in the
 * registry (`proofs`); the others from their last result on this commit. Pure.
 * @param {ReleaseStep} step @param {ReleaseState} state @param {Proofs} proofs
 * @returns {'fait' | 'rouge' | 'a-faire'}
 */
export function stepStatus(step, state, proofs) {
  const result = state.etapes[step.nom]
  const ran = result && result.commit === state.commit ? result : null
  if (step.preuve) {
    if (proofs[step.preuve] === null) return 'fait'
    return ran && !ran.ok ? 'rouge' : 'a-faire'
  }
  return ran ? (ran.ok ? 'fait' : 'rouge') : 'a-faire'
}

/** The first step not done (a red one plays again). @returns {ReleaseStep | null} */
export const nextStep = (plan, state, proofs) =>
  plan.find((step) => stepStatus(step, state, proofs) !== 'fait') ?? null

/**
 * A step's result noted on the frozen commit, and its length kept for the next estimates. Pure.
 * @param {ReleaseState} state @param {{ nom: string, ok: boolean, debut: number, fin: number }} result
 * @returns {ReleaseState}
 */
export const recordStep = (state, { nom, ok, debut, fin }) => ({
  ...state,
  etapes: { ...state.etapes, [nom]: { ok, commit: state.commit, debut, fin } },
  durees: { ...state.durees, [nom]: fin - debut },
})

/** Minutes, said as « 12 min » or « 1 h 05 ». */
export function lengthSaid(ms) {
  const minutes = Math.max(0, Math.round(ms / 60_000))
  if (minutes < 60) return `${String(minutes)} min`
  return `${String(Math.floor(minutes / 60))} h ${String(minutes % 60).padStart(2, '0')}`
}

/**
 * Where the release stands, in lines: the frozen commit and since when, each step, what is left
 * (each step left at its last length, « ? » never measured), and what to run next. Pure.
 * @param {ReleaseStep[]} plan @param {ReleaseState} state @param {Proofs} proofs @param {number} now
 * @returns {string[]}
 */
export function conductorLines(plan, state, proofs, now) {
  const lines = [
    `${state.branche} : commit ${state.commit.slice(0, 7)}, figé il y a ${lengthSaid(now - state.figeA)}${state.figements.length > 1 ? ` (${String(state.figements.length - 1)} fois avancé depuis)` : ''}`,
  ]
  let left = 0
  let unknown = 0
  for (const step of plan) {
    const status = stepStatus(step, state, proofs)
    const result = state.etapes[step.nom]
    const usual = state.durees[step.nom]
    if (status === 'fait')
      lines.push(
        `  ✓ ${step.nom}${result && result.commit === state.commit ? ` (${lengthSaid(result.fin - result.debut)})` : ''}`,
      )
    else {
      if (usual === undefined) unknown++
      else left += usual
      const why = step.preuve && proofs[step.preuve] ? ` : ${proofs[step.preuve] ?? ''}` : ''
      lines.push(
        `  ${status === 'rouge' ? '✗' : '·'} ${step.nom}${usual === undefined ? '' : ` (~${lengthSaid(usual)})`}${status === 'rouge' ? ' rouge' : ''}${why}`,
      )
    }
  }
  const next = nextStep(plan, state, proofs)
  if (!next) {
    lines.push('Tout est fait pour ce commit. Avec l’accord du porteur : pnpm release --pousser')
    return lines
  }
  const steps = plan.filter((step) => stepStatus(step, state, proofs) !== 'fait').length
  lines.push(
    `Reste : ${String(steps)} étape${steps > 1 ? 's' : ''}, ~${lengthSaid(left)}${unknown ? ` et ${String(unknown)} jamais mesurée${unknown > 1 ? 's' : ''}` : ''}.`,
  )
  lines.push(
    next.main
      ? `Ensuite, à la main : ${next.nom}${next.commande ? ` (${next.commande})` : ''}, puis pnpm release --fait "${next.nom}"`
      : `Ensuite : pnpm release --suivante (${next.nom})`,
  )
  return lines
}

/**
 * Why the frozen commit may not leave yet: the steps not done for it (null: every one is). Pure.
 * @param {ReleaseStep[]} plan @param {ReleaseState} state @param {Proofs} proofs
 */
export function stepsRefusal(plan, state, proofs) {
  const left = plan.filter((step) => stepStatus(step, state, proofs) !== 'fait')
  if (!left.length) return null
  return `Étapes pas faites pour le commit figé ${state.commit.slice(0, 7)} : ${left.map((step) => step.nom).join(', ')}. pnpm release dit la suivante.`
}

/** A scheduled workflow whose last run is older than this has stopped (none runs less than daily). */
export const STALE_HOURS = 24

/**
 * Why the release may not leave without its audits: a step of `pnpm audits --avec tout` with no
 * green result under the fingerprint of the commit that leaves (`planned`, its steps and their
 * keys); null when it may. Pure.
 * @param {{ required: boolean, planned: { nom: string, key: string | null }[],
 *   entries: Record<string, any>[] }} state `entries`: the machine's one place of results
 * @returns {string | null}
 */
export function auditRefusal({ required, planned, entries }) {
  if (!required) return null
  const results = entries.filter((entry) => entry.kind === 'controle')
  const green = new Set(results.filter((entry) => entry.ok === true).map((e) => e.empreinte))
  const red = new Set(results.filter((entry) => entry.ok === false).map((e) => e.empreinte))
  const missing = planned.filter((step) => step.key && !green.has(step.key))
  if (!missing.length) return null
  const said = missing.map((step) => `${step.nom}${red.has(step.key) ? ' (rouge)' : ''}`)
  return `Les audits n’ont pas de vert pour le commit qui part : ${said.join(', ')}. Lancer \`pnpm audits --avec tout\` sur ce commit (seuls les outils dont les fichiers ont changé rejouent), corriger ce qui est rouge, et relancer pnpm release.`
}

/**
 * The last run of each watched workflow, in a line: what to look at before the release.
 * Only a run started by its schedule can be late: one run by hand or by a push (monitor.yml,
 * deploy.yml after a weekly release) is as old as the last time someone needed it.
 * @param {{ workflow: string, run: { conclusion: string, status: string, createdAt: string, databaseId: number, event?: string } | null }[]} runs
 * @param {Date} now
 */
export function workflowLines(runs, now) {
  return runs.map(({ workflow, run }) => {
    if (!run) return `? ${workflow} : aucun passage trouvé`
    const hours = (now.getTime() - new Date(run.createdAt).getTime()) / 3_600_000
    const when = `${run.createdAt.slice(0, 16).replace('T', ' ')} UTC`
    const stale =
      run.event === 'schedule' && hours > STALE_HOURS
        ? ` ; plus rien depuis ${String(Math.floor(hours / 24))} j`
        : ''
    const ok = run.conclusion === 'success' && !stale
    const state = run.status !== 'completed' ? run.status : run.conclusion
    return `${ok ? '✓' : '✗'} ${workflow} : ${state} le ${when}${stale}${ok ? '' : ` (gh run view ${String(run.databaseId)} --log)`}`
  })
}

/**
 * What the production answers, in a line per address: what monitor.yml checks, before the release.
 * @param {string} host
 * @param {{ path: string, status: number | null, body: string }[]} answers `status` null: no answer
 * @returns {string[]}
 */
export function productionLines(host, answers) {
  return answers.map(({ path, status, body }) => {
    const url = `https://${host}${path}`
    if (status === null) return `✗ ${url} : aucune réponse`
    let ok = status >= 200 && status < 300
    if (ok && path === '/api/health') {
      try {
        const health = /** @type {{ status?: string, database?: string }} */ (JSON.parse(body))
        ok = health.status === 'ok' && health.database === 'connected'
      } catch {
        ok = false
      }
      if (!ok) return `✗ ${url} : ${String(status)}, base non connectée (${body.slice(0, 80)})`
    }
    return `${ok ? '✓' : '✗'} ${url} : ${String(status)}`
  })
}

/**
 * The release branch of a day (Paris time), with a suffix when that day already has one.
 * @param {Date} now
 * @param {string[]} existing remote branch names
 * @returns {string}
 */
export function releaseBranch(now, existing) {
  const day = parisDay(now)
  const taken = new Set(existing)
  let name = `release/${day}`
  for (let index = 2; taken.has(name); index++) name = `release/${day}-${String(index)}`
  return name
}

/**
 * The pull request's description: what the release brings, and how it goes on.
 * @param {string[]} subjects commit subjects, newest first
 * @returns {string}
 */
export function releaseBody(subjects) {
  return [
    '## Ce que la release apporte',
    '',
    ...subjects.map((subject) => `- ${subject}`),
    '',
    '## Suite',
    '',
    '- La CI vérifie cette pull request sans rien déployer.',
    '- CI verte et accord du porteur : fusionner. Seule la fusion déploie le site (deploy.yml) et',
    '  livre l’app (app.yml) ; ses tests ne sont pas rejoués, l’arbre est le même.',
  ].join('\n')
}

const run = (command, args) => spawnSync(command, args, { encoding: 'utf8' })
const must = (command, args) => {
  const result = run(command, args)
  if (result.status !== 0)
    throw new Error(`${command} ${args.join(' ')} :\n${result.stderr || result.stdout}`)
  return result.stdout.trim()
}

/** The release's settings and steps, from audits.site.json (none: an empty object). */
function siteSettings() {
  const config = existsSync('audits.site.json')
    ? JSON.parse(readFileSync('audits.site.json', 'utf8'))
    : {}
  return { config, settings: config.release ?? {} }
}

/**
 * The proofs of a commit, each one's refusal (null: it holds): the full suite, the audits, the
 * Linux rehearsal; only those the site asks for, or a step proves.
 * @param {string} from @param {Record<string, any>} config @param {Record<string, any>} settings
 * @param {Set<string>} wanted
 * @returns {Proofs}
 */
function proofsOf(from, config, settings, wanted) {
  const day = parisDay(new Date())
  /** @param {string} a @param {string} b @returns {string[] | null} */
  const diff = (a, b) => {
    const files = run('git', ['diff', '--name-only', a, b])
    return files.status === 0 ? files.stdout.split('\n').filter(Boolean) : null
  }
  const reports = reportsFolder(
    undefined,
    config,
    dirname(must('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'])),
    siteSlug(),
  )
  /** @type {Proofs} */
  const proofs = {}
  if (settings.exigerAudits === true || wanted.has('audits')) {
    // The same plan and fingerprints as `pnpm audits --avec tout` would make today, on the
    // commit that leaves.
    const previousName = existsSync(reports)
      ? readdirSync(reports)
          .filter((name) => /^\d{4}-\d{2}-\d{2}\.json$/.test(name) && name < `${day}.json`)
          .sort()
          .at(-1)
      : undefined
    const previous = previousName
      ? JSON.parse(readFileSync(join(reports, previousName), 'utf8'))
      : null
    const measures = '<mesures>'
    const tree = treeLines(must('git', ['ls-tree', '-r', from]), reports)
    const planned = plannedSteps({
      measures,
      previous,
      avec: ['tout'],
      site: config.etapes ?? [],
      siteAudit: existsSync(SITE_AUDIT),
    }).map((step) => ({ nom: step.nom, key: stepKey(step, { measures, tree, previous }) }))
    proofs.audits = auditRefusal({ required: true, planned, entries: readEntries(historyFile()) })
  }
  if (settings.exigerRepetition === true || wanted.has('repetition'))
    proofs.repetition = rehearsalRefusal({
      required: true,
      commit: from,
      entries: readEntries(historyFile()),
    })
  if (settings.exigerSuite === true || wanted.has('suite')) {
    // Only a commit the full suite passed on here (pnpm test --complet, nothing skipped: règle du
    // porteur, 10 December 2026), from this clean folder, or such a commit with the day's report
    // added (a report kept in the repository, the kit's default).
    const here = workingState('.')
    proofs.suite = pushRefusal({
      from,
      head: here.head,
      clean: here.clean,
      // The whole records: a targeted one is checked again, never taken for a full run.
      tested: readTested(testedRecord('.')),
      allowed: reports === REPORTS ? [`${REPORTS}/${day}.md`, `${REPORTS}/${day}.json`] : [],
      diff,
      apart: existsSync('package.json') ? apartFromSite('.') : undefined,
    })
  }
  return proofs
}

/** What the release watches before anything leaves: the workflows, the production. */
function showWatched(settings) {
  const watched = /** @type {string[]} */ (settings.surveiller ?? [])
  if (watched.length) {
    console.log('\nDerniers passages :')
    const runs = watched.map((workflow) => {
      const listed = run('gh', [
        'run',
        'list',
        '--workflow',
        workflow,
        '-L',
        '1',
        '--json',
        'conclusion,status,createdAt,databaseId,event',
      ])
      const parsed = listed.status === 0 ? JSON.parse(listed.stdout || '[]') : []
      return { workflow, run: parsed[0] ?? null }
    })
    for (const line of workflowLines(runs, new Date())) console.log(`  ${line}`)
  }
  if (settings.verifierProduction === true) {
    const host = must('python3', ['deploy/site_config.py', 'host'])
    console.log(`\nProduction (${host}) :`)
    const answers = ['/api/health', '/fr', '/en'].map((path) => {
      const asked = run('curl', [
        '--silent',
        '--retry',
        '2',
        '--max-time',
        '20',
        '--write-out',
        '\n%{http_code}',
        `https://${host}${path}`,
      ])
      const lines = asked.stdout.split('\n')
      const code = Number(lines.pop())
      return { path, status: asked.status === 0 && code ? code : null, body: lines.join('\n') }
    })
    for (const line of productionLines(host, answers)) console.log(`  ${line}`)
  }
}

/** The release branches already on GitHub. */
const remoteReleases = () =>
  must('git', ['ls-remote', '--heads', 'origin', 'release/*'])
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('\trefs/heads/')[1] ?? '')

/** A command of a step, run in this folder, its output shown; true when it passed. */
const play = (command) =>
  spawnSync('sh', ['-c', command], { stdio: 'inherit', env: process.env }).status === 0

function main() {
  const { values } = parseArgs({
    options: {
      pousser: { type: 'boolean', default: false },
      depuis: { type: 'string', default: 'main' },
      figer: { type: 'boolean', default: false },
      suivante: { type: 'boolean', default: false },
      fait: { type: 'string' },
    },
  })
  const { config, settings } = siteSettings()
  if (settings.exigerRapport !== undefined)
    throw new Error(
      'audits.site.json : release.exigerRapport s’appelle exigerAudits (la preuve est au registre de la machine, plus un rapport committé).',
    )
  const plan = /** @type {ReleaseStep[]} */ (settings.etapes ?? [])
  if (!plan.length && (values.figer || values.suivante || values.fait !== undefined))
    throw new Error(
      'Pas d’étapes de release pour ce site (audits.site.json, release.etapes) : pnpm release [--pousser] seulement.',
    )
  must('git', ['fetch', '--quiet', 'origin'])
  const stateFile = releaseStateFile(
    must('git', ['rev-parse', '--path-format=absolute', '--git-common-dir']),
  )
  /** @type {ReleaseState | null} */
  const saved = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : null
  const today = parisDay(new Date())
  /** @param {ReleaseState} state */
  const save = (state) => writeFileSync(stateFile, `${JSON.stringify(state, null, 2)}\n`)
  const wanted = new Set(plan.flatMap((step) => (step.preuve ? [step.preuve] : [])))

  if (values.figer) {
    const commit = must('git', ['rev-parse', '--verify', `${values.depuis}^{commit}`])
    if (run('git', ['merge-base', '--is-ancestor', 'origin/main', commit]).status !== 0)
      throw new Error(`${values.depuis} ne contient pas origin/main : le mettre à jour d’abord.`)
    const sameDay = saved?.jour === today ? saved : null
    const branch = sameDay?.branche ?? releaseBranch(new Date(), remoteReleases())
    const changed = sameDay
      ? run('git', ['diff', '--name-only', sameDay.commit, commit])
          .stdout.split('\n')
          .filter(Boolean)
      : []
    const state = freezeRelease(saved, plan, {
      commit,
      day: today,
      branch,
      now: Date.now(),
      changed,
    })
    must('git', ['branch', '--force', branch, commit])
    save(state)
    console.log(
      `Figé : ${branch} sur ${commit.slice(0, 7)} (branche locale ; rien n’est poussé).\n`,
    )
    for (const line of conductorLines(
      plan,
      state,
      proofsOf(commit, config, settings, wanted),
      Date.now(),
    ))
      console.log(line)
    return
  }

  const frozen = plan.length ? (saved?.jour === today ? saved : null) : null
  if (plan.length && !frozen)
    throw new Error(
      'Pas de release figée aujourd’hui : pnpm release --figer [--depuis main] d’abord.',
    )

  if (frozen && values.fait !== undefined) {
    const step = plan.find((entry) => entry.nom === values.fait)
    if (!step)
      throw new Error(`Pas d’étape « ${values.fait} » : ${plan.map((e) => e.nom).join(', ')}.`)
    if (step.preuve)
      throw new Error(
        `« ${step.nom} » se prouve au registre (${step.preuve}) : pnpm release --suivante la joue.`,
      )
    const now = Date.now()
    const state = recordStep(frozen, { nom: step.nom, ok: true, debut: now, fin: now })
    save(state)
    for (const line of conductorLines(
      plan,
      state,
      proofsOf(state.commit, config, settings, wanted),
      now,
    ))
      console.log(line)
    return
  }

  if (frozen && values.suivante) {
    const step = nextStep(plan, frozen, proofsOf(frozen.commit, config, settings, wanted))
    if (!step) {
      console.log('Tout est fait pour ce commit. Avec l’accord du porteur : pnpm release --pousser')
      return
    }
    if (step.main)
      throw new Error(
        `« ${step.nom} » se fait à la main${step.commande ? ` (${step.commande})` : ''}, puis pnpm release --fait "${step.nom}".`,
      )
    if (!step.commande) throw new Error(`« ${step.nom} » n’a pas de commande (audits.site.json).`)
    // A step checks the frozen commit, in a clean folder: never the work of the day around it.
    const here = workingState('.')
    const onBranch = run('git', ['symbolic-ref', '--quiet', '--short', 'HEAD']).stdout.trim()
    if (here.head !== frozen.commit || !here.clean || onBranch !== frozen.branche)
      throw new Error(
        `Ce dossier doit être propre et sur la branche figée ${frozen.branche} (${frozen.commit.slice(0, 7)}) : git switch ${frozen.branche}, ou un worktree à part. Sur elle, chaque demande à la porte est celle de la release.`,
      )
    if (step.reserver) {
      console.log(`Machine demandée pour la release : ${step.reserver}`)
      if (!play(step.reserver)) throw new Error(`La machine n’a pas été donnée (${step.reserver}).`)
    }
    console.log(`▸ ${step.nom} : ${step.commande}`)
    const debut = Date.now()
    const ok = play(step.commande)
    const state = recordStep(frozen, { nom: step.nom, ok, debut, fin: Date.now() })
    save(state)
    // Kept until the last step that asks for it.
    const after = plan.slice(plan.indexOf(step) + 1)
    if (step.reserver && settings.rendre && !after.some((entry) => entry.reserver))
      play(settings.rendre)
    console.log('')
    for (const line of conductorLines(
      plan,
      state,
      proofsOf(state.commit, config, settings, wanted),
      Date.now(),
    ))
      console.log(line)
    if (!ok) process.exitCode = 1
    return
  }

  const from = frozen?.commit ?? must('git', ['rev-parse', '--verify', `${values.depuis}^{commit}`])
  if (run('git', ['merge-base', '--is-ancestor', 'origin/main', from]).status !== 0)
    throw new Error(`${values.depuis} ne contient pas origin/main : le mettre à jour d’abord.`)
  const subjects = must('git', ['log', '--no-merges', '--format=%s', `origin/main..${from}`])
    .split('\n')
    .filter(Boolean)
  if (!subjects.length) throw new Error('Rien de nouveau par rapport à origin/main.')
  const branch = frozen?.branche ?? releaseBranch(new Date(), remoteReleases())
  console.log(`${branch} : ${String(subjects.length)} commits depuis origin/main\n`)
  for (const subject of subjects) console.log(`  ${subject}`)
  showWatched(settings)
  const proofs = proofsOf(from, config, settings, wanted)
  if (frozen) {
    console.log('')
    for (const line of conductorLines(plan, frozen, proofs, Date.now())) console.log(line)
  }
  const refusals = [
    settings.exigerAudits === true ? proofs.audits : null,
    settings.exigerRepetition === true ? proofs.repetition : null,
    frozen ? stepsRefusal(plan, frozen, proofs) : null,
  ].filter(Boolean)
  for (const refusal of refusals) console.log(`\n${refusal}`)
  if (!values.pousser) {
    console.log('\nRien n’est poussé. Avec l’accord du porteur : pnpm release --pousser')
    return
  }
  if (refusals.length) throw new Error(`Rien n’est poussé. ${refusals.join(' ')}`)
  if (settings.exigerSuite === true && proofs.suite)
    throw new Error(`Rien n’est poussé. ${proofs.suite}`)
  must('git', ['push', 'origin', `${from}:refs/heads/${branch}`])
  const url = must('gh', [
    'pr',
    'create',
    '--base',
    'main',
    '--head',
    branch,
    '--title',
    `Release ${branch.slice('release/'.length)}`,
    '--body',
    releaseBody(subjects),
  ])
  console.log(
    `\nPull request : ${url}\nLa CI la vérifie ; la fusion (qui déploie) attend l’accord du porteur.`,
  )
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    main()
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
