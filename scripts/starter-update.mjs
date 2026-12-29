#!/usr/bin/env node
// Keeps a site up to date with the starter, like a package it embeds. Run in the site:
//
//   node scripts/starter-update.mjs update [--to <ref>]      (pnpm starter:update)
//   node scripts/starter-update.mjs update --site <dir>      (in the kit, for a site whose copy is too old)
//   node scripts/starter-update.mjs add <piece>              (pnpm starter:add <piece>)
//   node scripts/starter-update.mjs adopt <ref> <piece…> [--repository <owner/name|path>]
//   node scripts/starter-update.mjs check [--repository <owner/name|path>]   (pnpm starter:check)
//   node scripts/starter-update.mjs effets [--depuis <ref>] [--jusqua <ref>] [--sites <dirs>]   (in the starter)
//
// The site records the starter version and the pieces it has in .starter.json. `update` merges each
// file of those pieces three ways (the starter at the recorded version, the starter now, the
// site's file) with `git merge-file`; conflicts are left with markers and listed. A new piece never
// arrives by itself: `add` installs it. Never commits. Standard library and the git CLI only (it runs
// in every site, Fontus included, and before `pnpm install`). Design:
// docs/superpowers/specs/2026-11-23-starter-update-design.md in infra-traefik.
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  readdirSync,
  rmdirSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import {
  blobId,
  blobIds,
  commitsAfter,
  executables,
  fetchStarter,
  isAncestor,
  isClean,
  listFiles,
  log,
  releasesBetween,
  resolveRef,
  show,
} from './starter/git.mjs'
import { effectsTable, siblingSites, siteIn } from './starter/effects.mjs'
import {
  handedOverReason,
  handedOverTo,
  isPerSite,
  parseManifest,
  sharedFiles,
  withRequired,
} from './starter/manifest.mjs'
import {
  SOURCE,
  addedByStarter,
  droppedByStarter,
  imports,
  withDependencies,
  withoutDependencies,
} from './starter/dependencies.mjs'
import {
  absentDeployItems,
  holdsDeployItems,
  withoutDeployItems,
} from './starter/absent-pieces.mjs'
import { pendingSteps, playSteps } from './starter/steps.mjs'
import { withSiteSecrets } from './starter/workflow-secrets.mjs'

const RECORD = '.starter.json'
/** The root of the site (or starter) this tool runs from: its own copy of the tool is there. */
const TOOL_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_REPOSITORY = 'NayanChauveau/site-starter'

class Refusal extends Error {}
/** A check that finds the site out of line: exit 1, like any difference. */
class Drift extends Error {}

const readRecord = () => {
  if (!existsSync(RECORD))
    throw new Refusal(
      `${RECORD} absent : ce site n’est pas rattaché au starter (node scripts/starter-update.mjs adopt <version> <briques…>).`,
    )
  const record = JSON.parse(readFileSync(RECORD, 'utf8'))
  return { repository: DEFAULT_REPOSITORY, ignore: [], ...record }
}
/**
 * Where the starter is read: --repository, then SITE_STARTER_REPOSITORY (this machine's clone, for a
 * branch never pushed such as « prochaine »), then the record's. Never written to the record.
 */
const sourceOf = (record, repository) =>
  repository ?? process.env['SITE_STARTER_REPOSITORY'] ?? record.repository
const writeRecord = (record) => writeFileSync(RECORD, `${JSON.stringify(record, null, 2)}\n`)

/**
 * The bricks a migration step ticked in .starter.json while it played (the realtime step's own):
 * those on disk now and not in `before`, the pieces read before the steps. The record written after
 * the steps keeps them, instead of the copy read before.
 */
const tickedBySteps = (before) => {
  const now = existsSync(RECORD) ? (readRecord().pieces ?? []) : []
  return now.filter((piece) => !before.includes(piece))
}
// The site's own configuration: its secrets fill the starter's deploy workflows (workflow-secrets.mjs).
const siteConfig = () =>
  existsSync('site.config.json') ? JSON.parse(readFileSync('site.config.json', 'utf8')) : {}

/** The site's files as git sees them (new ones of this update included, ignored ones left out). */
const siteFiles = () =>
  spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    encoding: 'utf8',
  })
    .stdout.split('\0')
    .filter((path) => path && existsSync(path))

/**
 * Removes from the site's package.json the dependencies the starter dropped between `before` and
 * `after`, when the site kept the starter's version and none of its files imports them any more.
 */
function dropDependencies(before, after) {
  const site = readSite('package.json')
  const dropped = droppedByStarter(before, after, site)
  if (dropped.length === 0) return { removed: [], kept: [] }
  const sources = siteFiles()
    .filter((path) => SOURCE.test(path))
    .map((path) => ({ path, text: readFileSync(path, 'utf8') }))
  const removed = []
  const kept = []
  for (const { name, same: unchanged } of dropped) {
    const user = sources.find(({ text }) => imports(text, name))
    if (!unchanged) kept.push(`${name} (version changée ici)`)
    else if (user) kept.push(`${name} (encore importé par ${user.path})`)
    else removed.push(name)
  }
  if (removed.length > 0) writeSite('package.json', withoutDependencies(site, removed))
  return { removed, kept }
}

/**
 * Adds to the site's package.json the dependencies the starter added between `before` and `after`,
 * at the starter's version and in its section, when a file of the site (the starter's files just
 * copied included) imports them; the others are reported, never added for nothing.
 */
function addDependencies(before, after) {
  const site = readSite('package.json')
  const added = addedByStarter(before, after, site)
  if (added.length === 0) return { added: [], unused: [] }
  const sources = siteFiles()
    .filter((path) => SOURCE.test(path))
    .map((path) => readFileSync(path, 'utf8'))
  const used = added.filter(({ name }) => sources.some((text) => imports(text, name)))
  const unused = added.filter((entry) => !used.includes(entry)).map(({ name }) => name)
  if (used.length > 0) writeSite('package.json', withDependencies(site, used))
  return { added: used.map(({ name, version }) => `${name}@${version}`), unused }
}

const isBinary = (buffer) => buffer.subarray(0, 8000).includes(0)
const same = (a, b) => a !== null && b !== null && Buffer.compare(a, b) === 0
const readSite = (path) => (existsSync(path) ? readFileSync(path) : null)
const writeSite = (path, content, executable = false) => {
  mkdirSync(dirname(path) || '.', { recursive: true })
  writeFileSync(path, content)
  if (executable) chmodSync(path, 0o755)
}
const MARKER = /^<<<<<<< site$/m
const TOOL = /^scripts\/starter(-update\.mjs|\/)/

/** Deletes a site file, then the folders it leaves empty (never the repository root). */
function removeSite(path) {
  rmSync(path)
  for (let folder = dirname(path); folder !== '.' && folder !== ''; folder = dirname(folder)) {
    if (readdirSync(folder).length) break
    rmdirSync(folder)
  }
}

/**
 * Finishes an update left with conflicts: plays the starter's migration steps it held back, then
 * records its version, once no conflict marker remains.
 */
async function finish() {
  const record = readRecord()
  if (!record.pending)
    throw new Refusal('Aucune mise à jour en attente (pending absent de .starter.json).')
  const remaining = (record.conflicts ?? []).filter((path) => {
    const content = readSite(path)
    return content !== null && !isBinary(content) && MARKER.test(content.toString('utf8'))
  })
  if (remaining.length) {
    console.log(
      ['Conflits encore présents :', ...remaining.map((path) => `  - ${path}`)].join('\n'),
    )
    return 1
  }
  const pending = record.pending
  const before = [...record.pieces]
  const ticked = []
  const steps = await stepsBetween(record, record.version, pending, (dir) => {
    ticked.push(...tickedBySteps(before))
    addTickedPieces(manifestAt(dir, resolveRef(dir, pending)), ticked)
  })
  record.pieces = [...record.pieces, ...ticked]
  if (steps.length)
    console.log(
      ['Étapes de migration du kit jouées :', ...steps.map((line) => `  - ${line}`)].join('\n'),
    )
  const next = { ...record, version: pending }
  delete next.pending
  delete next.conflicts
  writeRecord(next)
  console.log(
    `Mise à jour terminée : version ${pending.slice(0, 7)} enregistrée dans ${RECORD}. Rien n’est commité.`,
  )
  return 0
}

/** Three-way merge of text with git merge-file: { content, conflict }. */
function merge(ours, base, theirs, labels) {
  const dir = mkdtempSync(join(tmpdir(), 'starter-merge-'))
  try {
    const files = ['ours', 'base', 'theirs'].map((name) => join(dir, name))
    writeFileSync(files[0], ours)
    writeFileSync(files[1], base)
    writeFileSync(files[2], theirs)
    const result = spawnSync(
      'git',
      ['merge-file', '-p', '--diff3', ...labels.flatMap((label) => ['-L', label]), ...files],
      { maxBuffer: 64 * 1024 * 1024 },
    )
    if (result.status === null || result.status < 0 || result.status > 127)
      throw new Error(`git merge-file : ${String(result.stderr)}`)
    return { content: result.stdout, conflict: result.status > 0 }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** The manifest at `rev`, or null when that version has none (before starter.json existed). */
function manifestAt(dir, rev) {
  const json = show(dir, rev, 'starter.json')
  return json ? parseManifest(json.toString('utf8')) : null
}

function dependencyVersions(json) {
  if (!json) return {}
  const parsed = JSON.parse(json.toString('utf8'))
  return { ...parsed.dependencies, ...parsed.devDependencies }
}

/**
 * A site that keeps its own starter.json (the manifest of its own pieces, a copy of the starter's
 * plus its modules, read by its checks) follows the starter's: each starter piece it holds, when the
 * starter changed it; the perSite patterns the starter added or removed; its handedOver. Seen on 24
 * December 2026: a site's copy did not know the starter's new tests, and its coverage check failed.
 * @returns {string[]} what changed, for the report
 */
function syncOwnManifest(baseManifest, manifest) {
  const own = readSite('starter.json')
  if (own === null || !baseManifest) return []
  const site = JSON.parse(own.toString('utf8'))
  if (!site?.pieces || !Array.isArray(site.perSite)) return []
  const changes = []
  const text = (value) => JSON.stringify(value ?? null)
  for (const [name, piece] of Object.entries(manifest.pieces))
    if (name in site.pieces && text(baseManifest.pieces[name]) !== text(piece)) {
      site.pieces[name] = piece
      changes.push(`brique ${name}`)
    }
  for (const glob of manifest.perSite)
    if (!baseManifest.perSite.includes(glob) && !site.perSite.includes(glob)) {
      site.perSite.push(glob)
      changes.push(`perSite + ${glob}`)
    }
  for (const glob of baseManifest.perSite)
    if (!manifest.perSite.includes(glob) && site.perSite.includes(glob)) {
      site.perSite = site.perSite.filter((entry) => entry !== glob)
      changes.push(`perSite − ${glob}`)
    }
  if (text(site.handedOver ?? {}) !== text(manifest.handedOver ?? {})) {
    site.handedOver = manifest.handedOver ?? {}
    changes.push('handedOver')
  }
  if (changes.length) writeSite('starter.json', `${JSON.stringify(site, null, 2)}\n`)
  return changes
}

/**
 * A brick a migration step ticked gets its piece in the site's own starter.json, as the starter's
 * manifest has it at `target`: syncOwnManifest, before the steps, follows only the pieces the site
 * already had. Without an own manifest, nothing.
 */
function addTickedPieces(manifest, ticked) {
  if (!manifest || !ticked.length) return []
  const own = readSite('starter.json')
  if (own === null) return []
  const site = JSON.parse(own.toString('utf8'))
  if (!site?.pieces || !Array.isArray(site.perSite)) return []
  const added = ticked.filter((name) => !(name in site.pieces) && name in manifest.pieces)
  for (const name of added) site.pieces[name] = manifest.pieces[name]
  if (added.length) writeSite('starter.json', `${JSON.stringify(site, null, 2)}\n`)
  return added.map((name) => `brique ${name}`)
}

/** Plays the steps from `base` to `target` with a fresh clone of the starter (`--continue`). */
async function stepsBetween(record, base, target, after = () => {}) {
  const starter = fetchStarter(sourceOf(record))
  try {
    const steps = await playOrExplain(starter.dir, base, target)
    after(starter.dir)
    return steps
  } finally {
    starter.cleanup()
  }
}

/** The steps from `base` to `target`; a failed one says how to come back to the site as it was. */
async function playOrExplain(dir, base, target) {
  try {
    return await playSteps(dir, target, pendingSteps(dir, base, target))
  } catch (error) {
    throw new Refusal(
      `${error instanceof Error ? error.message : String(error)}\nVersion non enregistrée. Pour revenir au site d’avant la mise à jour : git restore . && git clean -fd, puis corriger l’étape dans le starter.`,
    )
  }
}

/**
 * Updates with the target version's own tool when it differs from this one (scripts/starter-update.mjs
 * and scripts/starter/): a site's copy is the old one, which may not read what the new manifest says
 * (`!motif` in perSite, `handedOver`, the migration steps). Seen on 23 December 2026: a site's old
 * copy took `!packages/contract/**` for a plain pattern, and the contract never arrived. The target's
 * tool runs on the same clone (SITE_STARTER_REPOSITORY), with `--to` the target; STARTER_UPDATE_TOOL
 * keeps it from starting itself again. Null: this tool is the target's, it goes on.
 */
function relaunchWithTargetTool(dir, target) {
  if (process.env['STARTER_UPDATE_TOOL'] === target) return null
  const tool = listFiles(dir, target).filter(
    (path) => path === 'scripts/starter-update.mjs' || path.startsWith('scripts/starter/'),
  )
  if (!tool.includes('scripts/starter-update.mjs')) return null
  const mine = (path) => readSite(join(TOOL_ROOT, path))
  if (tool.every((path) => same(mine(path), show(dir, target, path)))) return null
  console.log(
    `L’outil de mise à jour du starter a changé : la mise à jour se fait avec celui de ${target.slice(0, 7)}.`,
  )
  const folder = mkdtempSync(join(tmpdir(), 'starter-tool-'))
  try {
    for (const path of tool) {
      mkdirSync(dirname(join(folder, path)), { recursive: true })
      writeFileSync(join(folder, path), show(dir, target, path) ?? '')
    }
    const result = spawnSync(
      process.execPath,
      [join(folder, 'scripts/starter-update.mjs'), 'update', '--to', target],
      {
        stdio: 'inherit',
        env: { ...process.env, STARTER_UPDATE_TOOL: target, SITE_STARTER_REPOSITORY: dir },
      },
    )
    return result.status ?? 1
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

async function update(options) {
  const record = readRecord()
  if (record.pending)
    throw new Refusal(
      `Une mise à jour vers ${record.pending.slice(0, 7)} attend la résolution de ses conflits : les résoudre, puis node scripts/starter-update.mjs update --continue.`,
    )
  if (!isClean('.', [RECORD]))
    throw new Refusal('Modifications non commitées : la mise à jour doit pouvoir être relue seule.')
  const starter = fetchStarter(sourceOf(record, options.repository))
  const recordedPieces = [...record.pieces]
  try {
    const base = resolveRef(starter.dir, record.version)
    // `branch` of .starter.json (« prochaine », the week's changes); the starter's main otherwise.
    const target = resolveRef(starter.dir, options.to ?? record.branch ?? 'HEAD')
    const relaunched = relaunchWithTargetTool(starter.dir, target)
    if (relaunched !== null) return relaunched
    const manifest = manifestAt(starter.dir, target)
    if (!manifest) throw new Refusal(`Le starter n’a pas de starter.json à ${target.slice(0, 7)}.`)
    // K7: a brick the kit ceded to its sites (`cededPieces`): the site that had it keeps its files,
    // as its own (no longer compared nor deleted), and the brick leaves its record.
    const cededPieces = record.pieces
      .filter((piece) => piece in (manifest.cededPieces ?? {}))
      .map((piece) => `${piece} (${manifest.cededPieces?.[piece] ?? ''})`)
    record.pieces = record.pieces.filter((piece) => !(piece in (manifest.cededPieces ?? {})))
    for (const piece of record.pieces)
      if (!(piece in manifest.pieces)) throw new Refusal(`Brique inconnue du starter : ${piece}.`)
    const baseManifest = manifestAt(starter.dir, base)
    const targetFiles = listFiles(starter.dir, target)
    const baseOnly = listFiles(starter.dir, base).filter((path) => !targetFiles.includes(path))
    const paths = [
      ...sharedFiles(manifest, targetFiles, record.pieces, record.ignore),
      ...sharedFiles(baseManifest ?? manifest, baseOnly, record.pieces, record.ignore),
    ]
    const labels = ['site', `starter ${base.slice(0, 7)}`, `starter ${target.slice(0, 7)}`]
    const executable = executables(starter.dir, target)
    // The starter as this site sees it: without the deploy lines of the pieces it does not have.
    const absent = absentDeployItems(
      [manifest, ...(baseManifest ? [baseManifest] : [])],
      record.pieces,
    )
    const config = siteConfig()
    const starterFile = (rev, path) => {
      const content = show(starter.dir, rev, path)
      if (content === null || isBinary(content)) return content
      return Buffer.from(
        withSiteSecrets(path, withoutDeployItems(path, content.toString('utf8'), absent), config),
      )
    }
    const report = {
      updated: [],
      added: [],
      deleted: [],
      conflicts: [],
      binary: [],
      keptDeleted: [],
      handedOver: [],
      becameSite: [],
      becameSiteKept: [],
    }
    for (const path of paths) {
      const before = starterFile(base, path)
      const after = starterFile(target, path)
      const ours = readSite(path)
      if (after === null) {
        if (ours === null) continue
        const reason = handedOverReason(manifest, path)
        const to = reason === null ? null : handedOverTo(manifest, path)
        const theirs = to ? starterFile(target, to) : null
        if (reason !== null && to && theirs !== null && same(ours, before) && !readSite(to)) {
          // Never changed here: the site receives the starter's new version, where it put it.
          writeSite(to, theirs, executable.has(to))
          removeSite(path)
          report.handedOver.push(`${path} → ${to} (${reason} ; version du starter reçue)`)
        } else if (reason !== null) {
          report.handedOver.push(`${path} (${reason})`)
        } else if (same(ours, before)) {
          removeSite(path)
          report.deleted.push(path)
        } else report.keptDeleted.push(path)
      } else if (ours === null) {
        writeSite(path, after, executable.has(path))
        report.added.push(path)
      } else if (same(before, after) || same(ours, after)) {
        continue
      } else if (same(ours, before)) {
        writeSite(path, after, executable.has(path))
        report.updated.push(path)
      } else if (isBinary(ours) || isBinary(after) || (before && isBinary(before))) {
        report.conflicts.push(path)
        report.binary.push(path)
      } else {
        const merged = merge(ours, before ?? Buffer.alloc(0), after, labels)
        writeSite(path, merged.content, executable.has(path))
        if (merged.conflict) report.conflicts.push(path)
        else report.updated.push(path)
      }
    }
    // Files of the site's pieces that became the site's own (perSite) at the target: a site that never
    // changed one receives the starter's version of it, as a model; one it changed stays as it is.
    const becameSite = baseManifest
      ? sharedFiles(
          baseManifest,
          listFiles(starter.dir, base),
          record.pieces,
          record.ignore,
        ).filter((path) => targetFiles.includes(path) && isPerSite(manifest, path))
      : []
    for (const path of becameSite) {
      const ours = readSite(path)
      if (ours === null) continue
      const after = starterFile(target, path)
      if (!same(ours, starterFile(base, path))) report.becameSiteKept.push(path)
      else if (after !== null && !same(ours, after)) {
        writeSite(path, after, executable.has(path))
        report.becameSite.push(path)
      }
    }
    const ownManifest = syncOwnManifest(baseManifest, manifest)
    const npm = {
      ...dropDependencies(
        show(starter.dir, base, 'package.json'),
        show(starter.dir, target, 'package.json'),
      ),
      ...addDependencies(
        show(starter.dir, base, 'package.json'),
        show(starter.dir, target, 'package.json'),
      ),
    }
    // The steps play on the merged files; with a conflict left, they wait for --continue.
    const steps = report.conflicts.length ? [] : await playOrExplain(starter.dir, base, target)
    const ticked = tickedBySteps(recordedPieces)
    record.pieces = [...record.pieces, ...ticked]
    ownManifest.push(...addTickedPieces(manifest, ticked))
    const heldSteps = report.conflicts.length ? pendingSteps(starter.dir, base, target) : []
    const touched = [...report.updated, ...report.added, ...report.conflicts]
    // Payload collections and globals live in the application code (src/), typed with these names.
    const schema = touched.filter(
      (path) =>
        /^src\/.*\.tsx?$/.test(path) &&
        /CollectionConfig|GlobalConfig/.test(
          show(starter.dir, target, path)?.toString('utf8') ?? '',
        ),
    )
    const starterVersions = dependencyVersions(show(starter.dir, target, 'package.json'))
    const siteVersions = dependencyVersions(readSite('package.json'))
    const dependencies = record.pieces
      .flatMap((piece) => manifest.pieces[piece].dependencies ?? [])
      .filter((name) => starterVersions[name] && starterVersions[name] !== siteVersions[name])
      .map(
        (name) =>
          `${name} : ${siteVersions[name] ?? 'absent'} ici, ${starterVersions[name]} dans le starter`,
      )
    // Files of the site's pieces at `base` that the starter moved to a piece the site lacks: left
    // as they are (the site may still use them), and reported.
    const movedAway = baseManifest
      ? sharedFiles(
          baseManifest,
          listFiles(starter.dir, base),
          record.pieces,
          record.ignore,
        ).filter(
          (path) =>
            existsSync(path) &&
            targetFiles.includes(path) &&
            !paths.includes(path) &&
            sharedFiles(manifest, [path], Object.keys(manifest.pieces), []).length > 0,
        )
      : []
    const available = Object.keys(manifest.pieces)
      .filter((piece) => !record.pieces.includes(piece))
      .map((piece) =>
        baseManifest && !(piece in baseManifest.pieces) ? `${piece} (nouveau)` : piece,
      )

    const section = (title, items) =>
      items.length ? [`${title} :`, ...items.map((item) => `  - ${item}`)] : []
    const releases = releasesBetween(starter.dir, base, target)
    const summary = [
      `Starter ${base.slice(0, 7)} → ${target.slice(0, 7)} (briques : ${record.pieces.join(', ')})`,
      ...section('Releases du kit traversées (une à la fois : --to <release>)', releases),
      ...section('Mis à jour', report.updated),
      ...section('Ajoutés', report.added),
      ...section('Supprimés', report.deleted),
      ...section('Supprimés dans le starter, modifiés ici (gardés)', report.keptDeleted),
      ...section(
        'Cédés au site par le starter (gardés, ce sont maintenant des fichiers du site)',
        report.handedOver,
      ),
      ...section(
        'Devenus des fichiers du site, jamais modifiés ici : version du starter reçue',
        report.becameSite,
      ),
      ...section(
        'Devenus des fichiers du site, modifiés ici : gardés tels quels',
        report.becameSiteKept,
      ),
      ...section(
        'Briques cédées au site par le starter (leurs fichiers restent, ce sont maintenant les siens)',
        cededPieces,
      ),
      ...section('Manifeste propre du site (starter.json) suivi', ownManifest),
      ...section('Passés dans une brique absente du site (laissés tels quels)', movedAway),
      ...(report.conflicts.some((path) => TOOL.test(path))
        ? [
            'Attention : l’outil de mise à jour lui-même est en conflit ; résoudre d’abord ses fichiers (scripts/starter-update.mjs, scripts/starter/), sinon --continue ne peut pas tourner.',
          ]
        : []),
      ...section(
        'Conflits à résoudre',
        report.conflicts.map((path) =>
          report.binary.includes(path)
            ? `${path} (binaire modifié des deux côtés : version du site gardée)`
            : path,
        ),
      ),
      ...section('Étapes de migration du kit jouées', steps),
      ...section('Étapes de migration du kit à jouer à --continue', heldSteps),
      ...section('Ignorés (ignore)', record.ignore),
      ...section('Dépendances npm différentes', dependencies),
      ...section(
        'Dépendances npm retirées par le starter, retirées de package.json (lancer pnpm install)',
        npm.removed,
      ),
      ...section('Dépendances npm retirées par le starter, gardées ici', npm.kept),
      ...section(
        'Dépendances npm ajoutées par le starter, ajoutées à package.json (lancer pnpm install)',
        npm.added,
      ),
      ...section('Dépendances npm ajoutées par le starter, inutilisées ici', npm.unused),
      ...section('Briques disponibles, non installées (pnpm starter:add <brique>)', available),
      ...(schema.length
        ? [
            'Le schéma a peut-être changé : lancer pnpm payload migrate:create et relire la migration,',
            'puis régénérer les types et la carte des imports (pnpm generate:types, pnpm generate:importmap).',
            ...schema.map((path) => `  - ${path}`),
          ]
        : []),
    ]
    if (
      !report.updated.length &&
      !report.added.length &&
      !report.deleted.length &&
      !report.becameSite.length &&
      !ownManifest.length &&
      !report.conflicts.length &&
      !steps.length &&
      !npm.removed.length &&
      !npm.added.length
    )
      summary.push('Rien à changer : le site est à jour pour ses briques.')
    summary.push(
      report.conflicts.length
        ? `Version non enregistrée (${RECORD}, « pending ») tant que les conflits restent : les résoudre, puis node scripts/starter-update.mjs update --continue.`
        : `Version enregistrée dans ${RECORD}. Rien n’est commité.`,
    )
    const reports = process.env['STARTER_UPDATE_REPORT_DIR'] ?? tmpdir()
    const file = join(reports, `starter-update-${basename(process.cwd())}-${target.slice(0, 7)}.md`)
    const commits = log(starter.dir, base, target)
    writeFileSync(
      file,
      [
        `Mise à jour depuis le starter (${base.slice(0, 7)} → ${target.slice(0, 7)})`,
        '',
        ...summary,
        '',
        'Changements du starter :',
        ...(commits.length ? commits.map((line) => `- ${line}`) : ['- aucun']),
        '',
      ].join('\n'),
    )
    // Recorded once the report is written: a failure before leaves the record as it was.
    writeRecord(
      report.conflicts.length
        ? { ...record, pending: target, conflicts: report.conflicts }
        : { ...record, version: target },
    )
    console.log([...summary, `Description de pull request : ${file}`].join('\n'))
    return report.conflicts.length ? 1 : 0
  } finally {
    starter.cleanup()
  }
}

const camel = (id) => id.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())

const MIGRATION_INDEX = 'src/migrations/index.ts'

/**
 * Adds one migration to src/migrations/index.ts (Payload's layout), last; false when the index is
 * missing or unreadable as such. Already listed: left as it is.
 */
function registerMigration(name) {
  const source = readSite(MIGRATION_INDEX)?.toString('utf8')
  if (!source) return false
  if (source.includes(`name: '${name}'`)) return true
  const imports = [...source.matchAll(/^import .*\n/gm)]
  const last = imports.at(-1)
  const end = source.lastIndexOf('\n]')
  if (!last || end < 0) return false
  const at = last.index + last[0].length
  const withImport = `${source.slice(0, at)}import * as migration_${name} from './${name}'\n${source.slice(at)}`
  const close = withImport.lastIndexOf('\n]')
  writeSite(
    MIGRATION_INDEX,
    `${withImport.slice(0, close)}\n  {\n    up: migration_${name}.up,\n    down: migration_${name}.down,\n    name: '${name}',\n  },${withImport.slice(close)}`,
  )
  return true
}

function add(name) {
  const record = readRecord()
  if (!isClean('.', [RECORD]))
    throw new Refusal('Modifications non commitées : l’ajout doit pouvoir être relu seul.')
  const starter = fetchStarter(sourceOf(record))
  try {
    const target = resolveRef(starter.dir, 'HEAD')
    if (resolveRef(starter.dir, record.version) !== target)
      throw new Refusal(
        `Le site n’est pas à la dernière version du starter : lancer d’abord pnpm starter:update, puis ajouter ${name}.`,
      )
    const manifest = manifestAt(starter.dir, target)
    if (!manifest) throw new Refusal(`Le starter n’a pas de starter.json à ${target.slice(0, 7)}.`)
    const pieces = withRequired(manifest, [name]).filter((piece) => !record.pieces.includes(piece))
    if (!pieces.length) {
      console.log(`${name} est déjà installée.`)
      return 0
    }
    const written = []
    const conflicts = []
    for (const path of sharedFiles(
      manifest,
      listFiles(starter.dir, target),
      pieces,
      record.ignore,
    )) {
      const theirs = show(starter.dir, target, path)
      const ours = readSite(path)
      if (ours === null) {
        writeSite(path, theirs)
        written.push(path)
      } else if (!same(ours, theirs)) {
        if (!isBinary(ours) && !isBinary(theirs))
          writeSite(
            path,
            merge(ours, Buffer.alloc(0), theirs, ['site', 'vide', `starter ${target.slice(0, 7)}`])
              .content,
          )
        conflicts.push(path)
      }
    }
    // The module's migrations (src/migrations is per site): a hand-written one (no Payload snapshot,
    // such as the accounts `auth` schema) cannot be regenerated, so it is copied and registered; a
    // generated one holds the starter's schema, so `pnpm payload migrate:create` redoes it here.
    const copiedMigrations = []
    const generatedMigrations = []
    for (const piece of pieces)
      for (const name of manifest.pieces[piece].migrations ?? []) {
        const path = `src/migrations/${name}.ts`
        const source = show(starter.dir, target, path)
        if (!source) continue
        if (show(starter.dir, target, `src/migrations/${name}.json`)) {
          generatedMigrations.push(name)
          continue
        }
        if (readSite(path) === null) writeSite(path, source)
        if (registerMigration(name)) copiedMigrations.push(name)
      }
    writeRecord({ ...record, pieces: withRequired(manifest, [...record.pieces, ...pieces]) })
    const versions = dependencyVersions(show(starter.dir, target, 'package.json'))
    const starterConfig = JSON.parse(
      show(starter.dir, target, 'site.config.json')?.toString('utf8') ?? '{}',
    )
    const steps = pieces.flatMap((piece) => {
      const entry = manifest.pieces[piece]
      const lines = []
      if (entry.module) {
        const symbol = `${camel(entry.module)}Module`
        lines.push(
          `src/modules/index.ts : ajouter import { ${symbol} } from './${entry.module}/module' et ${symbol} dans la liste.`,
        )
        const config = starterConfig.modules?.[entry.module]
        if (config)
          lines.push(
            `site.config.json : modules.${entry.module} (valeurs du starter : ${JSON.stringify(config)}).`,
          )
      }
      for (const dependency of entry.dependencies ?? [])
        lines.push(
          `pnpm add ${dependency}${versions[dependency] ? `@${versions[dependency]}` : ''}`,
        )
      // The deploy lines only this module reads: pnpm module:remove took them out of these files, and
      // pnpm starter:update leaves them out while the piece is absent.
      for (const secret of entry.secrets ?? [])
        lines.push(
          `secret ${secret} : l’ajouter à deploy.requiredSecrets et github.secrets de site.config.json, puis node scripts/workflow-secrets.mjs --ecrire (il le nomme dans .github/workflows/deploy.yml et deploy-preprod.yml), l’ajouter à l’environnement de docker-compose.prod.yml (${secret}: \${${secret}:-}), puis le créer dans GitHub (bash scripts/github-secrets.sh le génère).`,
        )
      if (entry.rateLimitedPaths?.length)
        lines.push(
          `docker-compose.prod.yml : ajouter au routeur -auth (limite de débit) ${entry.rateLimitedPaths.join(', ')}.`,
        )
      return lines
    })
    console.log(
      [
        `Briques ajoutées : ${pieces.join(', ')} (starter ${target.slice(0, 7)}).`,
        ...(written.length ? ['Fichiers écrits :', ...written.map((path) => `  - ${path}`)] : []),
        ...(conflicts.length
          ? ['Conflits à résoudre :', ...conflicts.map((path) => `  - ${path}`)]
          : []),
        'Reste à faire à la main :',
        ...steps.map((step) => `  - ${step}`),
        ...(copiedMigrations.length
          ? [
              `  - migrations écrites à la main copiées et inscrites dans src/migrations/index.ts : ${copiedMigrations.join(', ')} ;`,
            ]
          : []),
        `  - pnpm payload migrate:create, puis relire la migration${generatedMigrations.length ? ` (elle refait pour ce site ${generatedMigrations.join(', ')} du starter)` : ''} ;`,
        '  - régénérer les types et la carte des imports (pnpm generate:types, pnpm generate:importmap).',
        `Brique(s) enregistrée(s) dans ${RECORD}. Rien n’est commité.`,
      ].join('\n'),
    )
    return conflicts.length ? 1 : 0
  } finally {
    starter.cleanup()
  }
}

function adopt(ref, names, repository = DEFAULT_REPOSITORY) {
  if (existsSync(RECORD))
    throw new Refusal(`${RECORD} existe déjà : ce site est déjà rattaché au starter.`)
  if (!names.length) throw new Refusal('Indiquer les briques du site (par exemple : deploy).')
  const starter = fetchStarter(repository)
  try {
    const version = resolveRef(starter.dir, ref)
    const manifest = manifestAt(starter.dir, 'HEAD')
    if (!manifest) throw new Refusal('Le starter n’a pas de starter.json.')
    const pieces = withRequired(manifest, names)
    writeRecord({ repository, version, pieces, ignore: [] })
    console.log(
      `${RECORD} écrit : starter ${version.slice(0, 7)}, briques ${pieces.join(', ')}. Aucun autre fichier modifié.`,
    )
    return 0
  } finally {
    starter.cleanup()
  }
}

/**
 * `check`: every file the starter gives this site (its pieces, without per-site and ignored files)
 * must be the starter's at the recorded version. A difference passes only when `.starter.json`
 * says why (`known`: { path: reason }, to carry into the starter) or when the file is the one of a
 * starter series not merged yet (`ahead`: [ref]; --repository reads it from a local clone).
 * Nothing runs it unless a site does (its fast loop): a site without these keys only compares.
 * Exit 0 aligned, 1 a difference, 2 refused.
 */
function check({ repository } = {}) {
  const record = readRecord()
  if (record.pending)
    throw new Refusal(`Une mise à jour vers ${record.pending.slice(0, 7)} attend --continue.`)
  const known = record.known ?? {}
  const starter = fetchStarter(sourceOf(record, repository))
  try {
    const version = resolveRef(starter.dir, record.version)
    // `branch`: the site may hold any file of a later commit of it (taken ahead from « prochaine »),
    // and its version must be one of that branch's commits.
    const branch = record.branch ? resolveRef(starter.dir, record.branch) : null
    if (branch && !isAncestor(starter.dir, version, branch))
      throw new Drift(
        `La version notée ${version.slice(0, 7)} n’est pas un commit de ${record.branch} : mettre le site à jour depuis ${record.branch} (pnpm starter:update).`,
      )
    const ahead = [
      ...(record.ahead ?? []).map((ref) => ({ rev: resolveRef(starter.dir, ref), label: 'série' })),
      ...(branch
        ? commitsAfter(starter.dir, version, branch).map((rev) => ({ rev, label: record.branch }))
        : []),
    ]
    const manifest = manifestAt(starter.dir, version)
    if (!manifest) throw new Refusal(`Le starter n’a pas de starter.json à ${version.slice(0, 7)}.`)
    const paths = sharedFiles(
      manifest,
      listFiles(starter.dir, version),
      record.pieces,
      record.ignore,
    )
    const absent = absentDeployItems([manifest], record.pieces)
    const config = siteConfig()
    const starterFile = (rev, path) => {
      const content = show(starter.dir, rev, path)
      if (content === null || isBinary(content)) return content
      return Buffer.from(
        withSiteSecrets(path, withoutDeployItems(path, content.toString('utf8'), absent), config),
      )
    }
    const drift = []
    const accepted = []
    const stale = Object.keys(known).filter((path) => !paths.includes(path))
    // One `ls-tree` and a hash here: a file the update would leave as the starter's raw bytes is
    // compared by its blob id, without reading the starter's copy (hundreds of processes saved).
    const ids = blobIds(starter.dir, version)
    const unchanged = (path, ours) =>
      ours !== null && !holdsDeployItems(path) && ids.get(path) === blobId(ours)
    for (const path of paths) {
      const ours = readSite(path)
      if (unchanged(path, ours) || same(ours, starterFile(version, path))) {
        if (path in known) stale.push(path)
        continue
      }
      const series = ahead.find(({ rev }) => same(ours, starterFile(rev, path)))
      if (series) accepted.push(`${path} : ${series.label} ${series.rev.slice(0, 7)}`)
      else if (path in known) accepted.push(`${path} : ${known[path]}`)
      else drift.push(ours === null ? `${path} (absent ici)` : path)
    }
    if (accepted.length)
      console.log(
        `Écarts connus (${accepted.length}) :\n${accepted.map((line) => `  - ${line}`).join('\n')}`,
      )
    if (!drift.length && !stale.length) {
      console.log(`Kit aligné : ${paths.length} fichiers du starter ${version.slice(0, 7)}.`)
      return 0
    }
    if (drift.length)
      console.log(
        [
          `Fichiers du kit qui diffèrent du starter ${version.slice(0, 7)} sans raison connue :`,
          ...drift.map((path) => `  - ${path}`),
          'Pour corriger : reprendre la version du kit,',
          `  git show ${version.slice(0, 7)}:<fichier> > <fichier>   (dans le dépôt site-starter)`,
          `  par exemple git show ${version.slice(0, 7)}:${drift[0].replace(/ \(absent ici\)$/, '')}`,
          'ou porter le changement dans site-starter (une branche, puis pnpm starter:update) ;',
          'en attendant sa fusion, `ahead` de .starter.json nomme la série, ou `known` dit pourquoi.',
        ].join('\n'),
      )
    if (stale.length)
      console.log(
        `Entrées de « known » sans écart (à retirer de .starter.json) :\n${stale.map((path) => `  - ${path}`).join('\n')}`,
      )
    return 1
  } finally {
    starter.cleanup()
  }
}

/**
 * `effets`, in the starter itself: the table « effet sur les autres sites » of `--depuis`..`--jusqua`
 * (origin/main..HEAD by default), for the sites next to it (`--sites a,b` for others).
 */
function effects({ depuis = 'origin/main', jusqua = 'HEAD', sites } = {}) {
  if (!existsSync('starter.json') || existsSync(RECORD))
    throw new Refusal(
      'effets se lance dans le dépôt du starter lui-même (starter.json, sans .starter.json).',
    )
  const manifest = parseManifest(readFileSync('starter.json', 'utf8'))
  // --sites reads those folders alone, never the rest of their parent (the system's temporary
  // folder, in the tests, where other runs come and go: série 56, 29 December 2026).
  const followers = sites
    ? sites.split(',').flatMap((dir) => siteIn(dir))
    : siblingSites(dirname(process.cwd()))
  console.log(effectsTable({ dir: '.', from: depuis, to: jusqua, manifest, sites: followers }))
  return 0
}

/**
 * `--site <dossier>`: this tool works on that site instead of the current folder, and reads the kit
 * from the clone it runs from when nothing else says where (--repository, SITE_STARTER_REPOSITORY).
 * For a site whose own copy is too old to read the kit as it is now (série 22, 26 December 2026: a
 * copy older than the relaunch, 23 December, stops at « Brique inconnue du starter : addresses »
 * once a brick is ceded), run from the kit: node scripts/starter-update.mjs update --site <dossier>.
 * The update gives the site the new copy, which does --continue and every later update.
 */
function onSite(dir) {
  if (!existsSync(join(dir, RECORD)))
    throw new Refusal(`--site ${dir} : pas de ${RECORD}, ce n’est pas un site du starter.`)
  if (!process.env['SITE_STARTER_REPOSITORY'] && existsSync(join(TOOL_ROOT, '.git')))
    process.env['SITE_STARTER_REPOSITORY'] = TOOL_ROOT
  process.chdir(dir)
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      to: { type: 'string' },
      repository: { type: 'string' },
      continue: { type: 'boolean' },
      depuis: { type: 'string' },
      jusqua: { type: 'string' },
      sites: { type: 'string' },
      site: { type: 'string' },
    },
  })
  if (values.site) onSite(values.site)
  const [command = 'update', ...rest] = positionals
  if (command === 'update' && rest.length === 0) return values.continue ? finish() : update(values)
  if (command === 'add' && rest.length === 1) return add(rest[0])
  if (command === 'check' && rest.length === 0) return check(values)
  if (command === 'effets' && rest.length === 0) return effects(values)
  if (command === 'adopt' && rest.length >= 1)
    return adopt(rest[0], rest.slice(1), values.repository)
  throw new Refusal(
    'Usage : node scripts/starter-update.mjs update [--to <version>] [--site <dossier>] | add <brique> | adopt <version> <briques…> | check [--repository <dépôt>] | effets [--depuis <ref>] [--jusqua <ref>] [--sites <dossiers>]',
  )
}

try {
  process.exitCode = await main()
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = error instanceof Drift ? 1 : error instanceof Refusal ? 2 : 3
}
