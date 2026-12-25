#!/usr/bin/env node
/**
 * Brings a branch up to date with main and moves its own Payload migration last, with a full
 * snapshot (pnpm db:migrate:rebase [--base main] [--sans-fusion]).
 *
 * Why: Payload diffs the configuration against the latest snapshot by file name
 * (src/migrations/*.json). A branch whose migration was created before one that main received
 * since ends up, once merged, with a migration that runs first, a snapshot missing main's changes,
 * and a next `migrate:create` that redoes or undoes them. On 3 December 2026 it broke several
 * merges.
 *
 * Steps (never commits):
 *   1. the branch's own migrations: src/migrations/<name>.ts that the base does not have; copied to
 *      a backup folder, then put back as HEAD has them (absent when new), the index too;
 *   2. the base merged in: uncommitted work set aside (a stash with its own tag, applied by its
 *      hash, never `stash pop`: other sessions share the stack), then a fast-forward when the
 *      branch has no commit of its own, `git merge --no-commit` otherwise, then the work put back.
 *      A conflict on a generated file (the migrations index, payload-types.ts, the import map) is
 *      settled by generating it again; any other one stops the script and says how to go on;
 *   3. the own migrations removed and one regenerated (`payload migrate:create <name>`) against
 *      the base's last snapshot: it holds only the branch's changes, runs last, and its snapshot
 *      is the whole merged schema. Nothing left to migrate: no migration;
 *   4. what the old migration did and the new one does not (hand-written SQL, a data backfill):
 *      listed, to carry over by hand. The old files stay in the backup folder.
 * `--sans-fusion`: steps 3 and 4 only, once a merge or its conflicts were settled by hand.
 * Payload's migrate:create reads no database (disableDBConnect): no Docker needed.
 */
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { tidyMigrationFile } from './migration-create.mjs'

export const DIR = 'src/migrations'
const STAMP = /^(\d{8})_(\d{6})(?:_(.*))?$/

/**
 * Migration names (without extension) of a list of file names, in Payload's order.
 * @param {string[]} files
 * @returns {string[]}
 */
export const migrationNames = (files) =>
  files
    .filter((file) => /\.(ts|js)$/.test(file) && !/^index\.(ts|js)$/.test(file))
    .map((file) => file.replace(/\.(ts|js)$/, ''))
    .sort()

/**
 * The branch's own migrations: on disk here, absent from the base.
 * @param {string[]} here
 * @param {string[]} base
 * @returns {string[]}
 */
export const ownMigrations = (here, base) => {
  const known = new Set(base)
  return here.filter((name) => !known.has(name))
}

/**
 * src/migrations/index.ts as Payload writes it (writeMigrationIndex), then formatted.
 * @param {string[]} names
 * @returns {string}
 */
export function migrationIndex(names) {
  const imports = names.map((name) => `import * as migration_${name} from './${name}'\n`).join('')
  const entries = names
    .map(
      (name) =>
        `  {\n    up: migration_${name}.up,\n    down: migration_${name}.down,\n    name: '${name}',\n  },\n`,
    )
    .join('')
  return `${imports}\nexport const migrations = [\n${entries}]\n`
}

const toDate = (name) => {
  const [, day, time] = name.match(STAMP) ?? []
  if (!day || !time) return null
  return new Date(
    `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}T${time.slice(0, 2)}:${time.slice(2, 4)}:${time.slice(4)}Z`,
  )
}
const stamp = (date) => {
  const [day, time] = date.toISOString().split('T')
  return `${day.replace(/\D/g, '')}_${time.split('.')[0].replace(/\D/g, '')}`
}

/**
 * The name a regenerated migration keeps: its own timestamp when it already sorts after every
 * migration of the base, one second after the base's last one otherwise (a hand-set timestamp in
 * the future, like 20261203_120000, may be ahead of the clock).
 * @param {string} created
 * @param {string[]} base
 * @returns {string}
 */
export function lastName(created, base) {
  const latest = [...base].sort().at(-1)
  if (!latest || created > latest) return created
  const [, , , label] = created.match(STAMP) ?? []
  const after = new Date((toDate(latest)?.getTime() ?? Date.now()) + 1000)
  return `${stamp(after)}${label ? `_${label}` : ''}`
}

/**
 * The SQL statements of the up function of a migration file.
 * @param {string} source
 * @returns {string[]}
 */
export function upStatements(source) {
  const up = source.split(/export async function down/)[0] ?? ''
  return [...up.matchAll(/sql`([\s\S]*?)`/g)]
    .flatMap(([, body]) => (body ?? '').split(/;\s*(?:\n|$)/))
    .map((statement) => statement.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
}

/**
 * Lines of code of an up function that are not generated SQL (a loop, a payload call…).
 * @param {string} source
 * @returns {string[]}
 */
export function handWritten(source) {
  const up = (source.split(/export async function down/)[0] ?? '').replace(/sql`[\s\S]*?`/g, '')
  return up
    .split('\n')
    .map((line) => line.trim())
    .filter(
      (line) =>
        line &&
        !line.startsWith('import ') &&
        !line.startsWith('//') &&
        !/^export async function up\(/.test(line) &&
        !/^await db\.execute\(\)?$/.test(line) &&
        !/^[})\]]+$/.test(line),
    )
}

const git = (args) => spawnSync('git', args, { encoding: 'utf8' })
const say = (text) => console.log(text)
class Stop extends Error {}

/** Files generated from the configuration: a conflict on them is settled by generating them again. */
const GENERATED = [
  `${DIR}/index.ts`,
  'src/payload-types.ts',
  'src/app/(payload)/admin/importMap.js',
]
const merging = () => existsSync(join(git(['rev-parse', '--git-dir']).stdout.trim(), 'MERGE_HEAD'))
const conflicts = () =>
  git(['diff', '--name-only', '--diff-filter=U']).stdout.split('\n').filter(Boolean)
const payload = (args) =>
  spawnSync(
    'node',
    ['--import', 'tsx', 'node_modules/payload/bin.js', '--disable-transpile', ...args],
    {
      stdio: 'inherit',
      env: {
        ...process.env,
        // The configuration only needs to load: migrate:create and generate:* open no database.
        PAYLOAD_SECRET: process.env.PAYLOAD_SECRET || 'migrations-rebase-loads-the-config-only',
        DATABASE_URL: process.env.DATABASE_URL || 'postgresql://build:build@127.0.0.1:1/build',
      },
    },
  )
const prettier = (...files) =>
  spawnSync('node_modules/.bin/prettier', ['--write', ...files], { stdio: 'ignore' })
/** Payload's index of the migrations on disk, formatted like the rest of the folder. */
const writeIndex = () => {
  writeFileSync(join(DIR, 'index.ts'), migrationIndex(migrationNames(readdirSync(DIR))))
  prettier(join(DIR, 'index.ts'))
}
/**
 * Conflicts on generated files only: this side kept for now, generated again at the end. Staged
 * during a merge (it needs them resolved), left unstaged otherwise, as the rest of the work.
 */
function settleGenerated(files) {
  for (const file of files) {
    git(['checkout', '--ours', '--', file])
    git(['add', '--', file])
    if (!merging()) git(['reset', '-q', '--', file])
  }
  return files.some((file) => file !== `${DIR}/index.ts`)
}

function main() {
  const { values } = parseArgs({
    options: {
      base: { type: 'string', default: 'main' },
      'sans-fusion': { type: 'boolean', default: false },
    },
  })
  const base = values.base
  const alone = values['sans-fusion']
  if (git(['rev-parse', '--verify', '--quiet', `${base}^{commit}`]).status !== 0)
    throw new Stop(`Base introuvable : ${base}.`)
  if (!alone && (merging() || conflicts().length))
    throw new Stop(
      'Une fusion ou des conflits sont en cours : les terminer, puis relancer avec --sans-fusion.',
    )
  const baseNames = migrationNames(
    git(['ls-tree', '--name-only', `${base}:${DIR}`])
      .stdout.split('\n')
      .filter(Boolean),
  )
  const own = ownMigrations(migrationNames(readdirSync(DIR)), baseNames)

  // Step 1: the branch's own migrations copied aside, with the index that lists them.
  const backup = mkdtempSync(join(tmpdir(), 'migrations-rebase-'))
  for (const name of [...own.flatMap((name) => [`${name}.ts`, `${name}.json`]), 'index.ts'])
    if (existsSync(join(DIR, name))) copyFileSync(join(DIR, name), join(backup, name))
  say(
    own.length
      ? `Migrations de la branche : ${own.join(', ')} (copie : ${backup})`
      : 'Aucune migration propre à la branche.',
  )
  const putBack = () => {
    for (const file of readdirSync(backup)) copyFileSync(join(backup, file), join(DIR, file))
  }
  let regenerate = false

  if (!alone) {
    // The migrations folder as HEAD has it: the merge only meets the base's own changes there.
    const tracked = new Set(git(['ls-tree', '--name-only', `HEAD:${DIR}`]).stdout.split('\n'))
    for (const file of own.flatMap((name) => [`${name}.ts`, `${name}.json`]))
      if (tracked.has(file)) git(['checkout', 'HEAD', '--', join(DIR, file)])
      else rmSync(join(DIR, file), { force: true })
    git(['checkout', 'HEAD', '--', join(DIR, 'index.ts')])

    // Step 2: uncommitted work set aside, the base merged in, the work put back on top.
    let stash = ''
    const tag = `migrations-rebase-${process.pid}-${Date.now()}`
    if (git(['status', '--porcelain']).stdout.trim()) {
      const pushed = git(['stash', 'push', '--include-untracked', '-m', tag])
      if (pushed.status !== 0) {
        putBack()
        throw new Stop(`Mise de côté impossible (git stash) :\n${pushed.stderr}`)
      }
      stash =
        git(['stash', 'list', '--format=%H %gs'])
          .stdout.split('\n')
          .find((line) => line.endsWith(tag))
          ?.split(' ')[0] ?? ''
      say(`Travail non committé mis de côté (stash ${stash.slice(0, 10)}).`)
    }
    const keep = stash
      ? `\nVotre travail non committé est dans le stash ${stash} : git stash apply ${stash}.`
      : ''
    const forward = git(['merge-base', '--is-ancestor', 'HEAD', base]).status === 0
    say(forward ? `Avance rapide sur ${base}…` : `Fusion de ${base}, sans commit…`)
    const merge = git(
      forward ? ['merge', '--ff-only', base] : ['merge', '--no-ff', '--no-commit', base],
    )
    if (merge.status !== 0) {
      const found = conflicts()
      const others = found.filter((file) => !GENERATED.includes(file))
      if (!found.length || others.length) {
        if (!stash) putBack()
        throw new Stop(
          `${merge.stdout}${merge.stderr}\n` +
            (others.length
              ? `Conflits à résoudre à la main : ${others.join(', ')}.`
              : 'Fusion refusée par git.') +
            `${keep}\nEnsuite : pnpm db:migrate:rebase --sans-fusion (copie des migrations de la branche : ${backup}).`,
        )
      }
      regenerate = settleGenerated(found) || regenerate
    }
    if (stash) {
      const applied = git(['stash', 'apply', stash])
      const found = conflicts()
      const others = found.filter((file) => !GENERATED.includes(file))
      if ((applied.status !== 0 && !found.length) || others.length) {
        putBack()
        throw new Stop(
          `${applied.stdout}${applied.stderr}\n` +
            (others.length
              ? `Votre travail remis en place entre en conflit avec ${base} : ${others.join(', ')} (marqueurs dans les fichiers).`
              : 'Remise en place du travail non committé impossible.') +
            ` Le stash ${stash} est gardé. Une fois les conflits résolus : pnpm db:migrate:rebase --sans-fusion.`,
        )
      }
      regenerate = settleGenerated(found) || regenerate
      // Dropped by its tag: other sessions push and drop on the same stack.
      const entry = git(['stash', 'list', '--format=%gd %gs'])
        .stdout.split('\n')
        .find((line) => line.endsWith(tag))
        ?.split(' ')[0]
      if (entry) git(['stash', 'drop', '-q', entry])
      say('Travail non committé remis en place.')
    }
  }

  // Step 3: the own migrations removed, the index of the base's ones, one migration regenerated.
  for (const file of own.flatMap((name) => [`${name}.ts`, `${name}.json`]))
    rmSync(join(DIR, file), { force: true })
  writeIndex()
  if (merging()) git(['add', '--', join(DIR, 'index.ts')])
  if (regenerate) {
    say('Types et carte des imports générés à nouveau (conflit sur un fichier généré).')
    if (payload(['generate:types']).status !== 0 || payload(['generate:importmap']).status !== 0)
      throw new Stop('payload generate:types ou generate:importmap a échoué.')
  }
  if (!own.length) return say('À jour. Rien à régénérer.')
  const label =
    own
      .map((name) => name.match(STAMP)?.[3] ?? '')
      .filter(Boolean)
      .join('_') || 'branche'
  say(`Régénération de la migration « ${label} » contre le dernier instantané de ${base}…`)
  const before = new Set(readdirSync(DIR))
  if (payload(['migrate:create', label, '--skip-empty']).status !== 0) {
    putBack()
    throw new Stop(`payload migrate:create a échoué : anciennes migrations remises (${backup}).`)
  }
  const fresh = migrationNames(readdirSync(DIR).filter((file) => !before.has(file)))
  if (!fresh[0]) {
    // Nothing generated is only true when the base already runs every statement of the branch's
    // migrations. Payload also writes nothing when it asks a question with no terminal to answer
    // it (« created or renamed from another column? »): on 13 December 2026 that removed five
    // migrations as « already done by main ».
    const baseSql = new Set(
      baseNames.flatMap((name) =>
        upStatements(git(['show', `${base}:${DIR}/${name}.ts`]).stdout ?? ''),
      ),
    )
    const notInBase = own
      .filter((name) => existsSync(join(backup, `${name}.ts`)))
      .flatMap((name) => upStatements(readFileSync(join(backup, `${name}.ts`), 'utf8')))
      .filter((statement) => !baseSql.has(statement))
    if (notInBase.length) {
      putBack()
      throw new Stop(
        `payload migrate:create n'a rien écrit, mais ${base} ne fait pas encore :\n` +
          notInBase.map((statement) => `  ${statement}`).join('\n') +
          `\nPayload a sans doute posé une question (une colonne créée ou renommée ?) sans terminal pour y répondre. ` +
          `Anciennes migrations remises (${backup}). Relancer dans un terminal : pnpm db:migrate:rebase --sans-fusion.`,
      )
    }
    writeIndex()
    say(
      `Plus rien à migrer : ${base} fait déjà ce que faisait ${own.join(', ')}. Migration retirée.`,
    )
  } else {
    const name = lastName(fresh[0], baseNames)
    if (name !== fresh[0])
      for (const ext of ['.ts', '.json'])
        renameSync(join(DIR, fresh[0] + ext), join(DIR, name + ext))
    writeIndex()
    tidyMigrationFile(join(DIR, `${name}.ts`))
    prettier(join(DIR, `${name}.ts`))
    say(`Migration régénérée : ${DIR}/${name}.ts (dernière, instantané complet).`)
    // Step 4: what the old one did that the new one does not.
    const now = new Set(upStatements(readFileSync(join(DIR, `${name}.ts`), 'utf8')))
    const old = own
      .filter((name) => existsSync(join(backup, `${name}.ts`)))
      .map((name) => readFileSync(join(backup, `${name}.ts`), 'utf8'))
    const missing = [
      ...old.flatMap(upStatements).filter((statement) => !now.has(statement)),
      ...old.flatMap(handWritten),
    ]
    if (missing.length) {
      say('\nÀ VÉRIFIER : l’ancienne migration faisait aussi ceci, que la nouvelle ne fait pas.')
      say(`Déjà fait par ${base}, ou écrit à la main (à reporter dans la nouvelle) ?`)
      for (const line of missing) say(`  ${line}`)
      say(`Anciens fichiers : ${backup}`)
    }
  }
  if (merging()) git(['add', '--all', '--', DIR])
  say(
    '\nÀ relancer : pnpm test --group=database (base vide migrée, aucune migration en attente). Rien n’est committé.',
  )
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    main()
  } catch (error) {
    if (!(error instanceof Stop)) throw error
    console.error(`\n${error.message}`)
    process.exitCode = 1
  }
}
