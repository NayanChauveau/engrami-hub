#!/usr/bin/env node
/**
 * The design system's guard: what a tool can see without an AI (DESIGN_SYSTEM.md, « Les outils du
 * design system »). Its folders, prefixes and files are the site's settings (site.config.json,
 * `designSystem`, read by ./reglages.mjs); a site without them never runs it.
 *
 * 1. Each component of the design system (`components.site`, and `components.app` for a site with
 *    an app) has its board (`boards.prefix`, `DS-<Name>`) in the mockups' canvas, its Storybook
 *    story on its side, and, with `components.contract`, its contract there (`<Name>Contract`).
 * 2. A file of the app's components with neither story nor board is a screen's block, not a
 *    component of the design system: it belongs elsewhere.
 * 3. No board without its component in the code, but for the foundations (`boards.foundations`).
 * 4. On the site, in the site's own files (never the kit's): no `.<prefix>` class defined outside
 *    `classes.stylesheet`, no `<prefix>` class used outside the components, no button, input,
 *    select or textarea styled outside the components.
 *
 * What is already there has a ratchet (`guard.ratchet`): something new fails; something better
 * must be lowered in the file (`--ecrire`), so it never goes back up. The canvas is where the
 * site's module says (`canvas(root)`): without it, as in CI, the boards are not judged, and the
 * guard says so. A board drawn before its component waits in `guard.inProgress`, 14 days at most.
 *
 *   node scripts/design-system/garde.mjs            check (the static group of `pnpm test`)
 *   node scripts/design-system/garde.mjs --ecrire   lower the ratchet to what is measured (never
 *                                                   raise it), then run `guard.alsoWrite`
 *
 * What stays an AI's, at the release's audit of the design system: a component that redoes another
 * under another name, a screen that strays from the spirit of its mockup.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'
import { isPerSite, pieceOf } from '../starter/manifest.mjs'
import { requireSettings, siteModule } from './reglages.mjs'

const STYLED_TAGS = new Set(['button', 'input', 'select', 'textarea'])
const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const read = (path) => readFileSync(path, 'utf8')
const files = (dir) => (existsSync(dir) ? readdirSync(dir) : [])
/** Every file under a folder, as paths relative to `root`. */
function walk(root, dir) {
  const out = []
  const visit = (path) => {
    for (const name of files(join(root, path))) {
      if (name === 'node_modules' || name.startsWith('.')) continue
      const child = path ? `${path}/${name}` : name
      if (statSync(join(root, child)).isDirectory()) visit(child)
      else out.push(child)
    }
  }
  visit(dir)
  return out
}

/** The components of one side: the .tsx files of its folder, stories aside. */
const componentsOf = (root, dir) =>
  files(join(root, dir))
    .filter((name) => name.endsWith('.tsx') && !name.endsWith('.stories.tsx'))
    .map((name) => name.slice(0, -4))

/** Whether a component has its story: `<Name>.stories.tsx`, or a story file importing it. */
function hasStory(root, dir, name) {
  return files(join(root, dir))
    .filter((file) => file.endsWith('.stories.tsx'))
    .some(
      (file) =>
        file === `${name}.stories.tsx` ||
        new RegExp(`from ['"]\\./${name}['"]`).test(read(join(root, dir, file))),
    )
}

/**
 * Whether a file is under a kit's pattern (not per-site, of a piece the site takes from the kit).
 * The site's own files are the others, and those absent from the kit although under its pattern
 * (a site's own sign-in form under the accounts' pattern).
 */
function underKitOf(root) {
  const manifest = JSON.parse(read(join(root, 'starter.json')))
  const kit = new Set(JSON.parse(read(join(root, '.starter.json'))).pieces ?? [])
  return (path) => !isPerSite(manifest, path) && kit.has(pieceOf(manifest, path) ?? '')
}

/** In one .tsx file: the design system's classes in className, and the form tags styled by hand. */
function scanTsx(text, path, prefix) {
  const used = new RegExp(`(^|\\s)${escapeRegExp(prefix)}[a-z0-9]`)
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let vs = 0
  let tags = 0
  const strings = (node, out) => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralLikeNode?.(node)) out.push(node.text)
    if (ts.isTemplateExpression(node)) {
      out.push(node.head.text)
      for (const span of node.templateSpans) out.push(span.literal.text)
    }
    ts.forEachChild(node, (child) => strings(child, out))
    return out
  }
  const visit = (node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const attributes = node.attributes.properties.filter(ts.isJsxAttribute)
      const named = (name) => attributes.find((attribute) => attribute.name.getText() === name)
      const className = named('className')
      if (
        className?.initializer &&
        strings(className.initializer, []).some((value) => used.test(value))
      )
        vs++
      if (STYLED_TAGS.has(node.tagName.getText()) && (className || named('style'))) tags++
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return { vs, tags }
}

const DAY = 86_400_000
/**
 * The boards in progress (`guard.inProgress`), checked: one line per board, with the
 * session carrying it, since when and until when, 14 days at most, and why. Friction of
 * 6 December 2026: a board added to the canvas before its component failed the guard, so the
 * pre-lot, of every other session.
 * @param {unknown} entries
 * @returns {{ planche: string, session: string, depuis: string, jusqua: string, raison: string }[]}
 */
export function checkInProgress(
  entries,
  { file = 'design-system-en-cours.json', prefix = 'DS-' } = {},
) {
  if (!Array.isArray(entries)) throw new Error(`${file} : une liste attendue.`)
  const date = /^\d{4}-\d{2}-\d{2}$/
  for (const entry of entries) {
    const where = `${file}, ${JSON.stringify(entry?.planche ?? entry)}`
    if (!String(entry?.planche ?? '').startsWith(prefix))
      throw new Error(
        `${where} : « planche » attendue, le nom d'une planche ${prefix}… du canevas.`,
      )
    for (const field of ['session', 'raison'])
      if (typeof entry[field] !== 'string' || !entry[field].trim())
        throw new Error(`${where} : « ${field} » attendue.`)
    for (const field of ['depuis', 'jusqua'])
      if (!date.test(String(entry[field])))
        throw new Error(`${where} : « ${field} » attendue, AAAA-MM-JJ.`)
    const days = (Date.parse(entry.jusqua) - Date.parse(entry.depuis)) / DAY
    if (days < 0 || days > 14)
      throw new Error(`${where} : en cours pour 14 jours au plus, de « depuis » à « jusqua ».`)
  }
  return entries
}

/**
 * The list of boards in progress only gets shorter (release of 8 December 2026: a board drawn
 * before its component is accepted, for a time that never grows). A board's date may never be
 * later than a date it had on main, in any version of the list, even once its line was removed:
 * one window per board, never extended. Returns what was extended.
 * @param {ReturnType<typeof checkInProgress>} entries the list now
 * @param {ReturnType<typeof checkInProgress>[]} history every version of the list on main
 * @returns {string[]}
 */
export function extended(entries, history) {
  /** @type {Map<string, string>} */
  const earliest = new Map()
  for (const version of history)
    for (const entry of version)
      if (!earliest.has(entry.planche) || entry.jusqua < String(earliest.get(entry.planche)))
        earliest.set(entry.planche, entry.jusqua)
  return entries
    .filter(
      (entry) => earliest.has(entry.planche) && entry.jusqua > String(earliest.get(entry.planche)),
    )
    .map(
      (entry) =>
        `planche en cours prolongée : ${entry.planche} jusqu’au ${entry.jusqua}, déjà jusqu’au ${String(earliest.get(entry.planche))} sur main : la liste ne fait que raccourcir, finir le composant`,
    )
}

/** Every version of the list of boards in progress on main, newest first; none without main (CI). */
function historyOnMain(root, file, prefix) {
  const log = spawnSync('git', ['log', '--format=%H', 'main', '--', file], {
    cwd: root,
    encoding: 'utf8',
  })
  if (log.status !== 0) return []
  return log.stdout
    .split('\n')
    .filter(Boolean)
    .flatMap((commit) => {
      const shown = spawnSync('git', ['show', `${commit}:${file}`], {
        cwd: root,
        encoding: 'utf8',
      })
      try {
        return shown.status === 0
          ? [checkInProgress(JSON.parse(shown.stdout), { file, prefix })]
          : []
      } catch {
        return []
      }
    })
}

/**
 * What the guard sees now. Without the canvas or the kit's clone (CI), the ratchet `base` stands in
 * for them: to tell a component known by its board alone from a screen's block, and the site's own
 * files under a kit's pattern from the kit's. So CI agrees with the Mac.
 * A board in progress (`enCours`, until its date included) is neither a board without a component
 * nor missing for its component; past its date it counts again, and the guard names its session.
 * @param {{ root: string, settings: import('./reglages.mjs').DesignSystemSettings, canvas?: string,
 *   kitFiles?: Set<string>, base?: { horsDesignSystem: string[], propresSousLeKit?: string[] },
 *   enCours?: ReturnType<typeof checkInProgress>, today?: string }} options
 */
export function measure({
  root,
  settings,
  canvas,
  kitFiles,
  base,
  enCours = [],
  today = new Date().toISOString().slice(0, 10),
}) {
  const { components: folders, classes, boards: planches } = settings
  const SITE_UI = folders.site
  const APP_UI = folders.app
  const prefix = planches.prefix
  const master = `${prefix}C-`
  const foundations = new Set(planches.foundations)
  const bare = (board) =>
    board.startsWith(master) ? board.slice(master.length) : board.slice(prefix.length)
  const active = enCours.filter((entry) => entry.jusqua >= today)
  const inProgress = new Set(active.map((entry) => entry.planche))
  const site = componentsOf(root, SITE_UI)
  const app = APP_UI ? componentsOf(root, APP_UI) : []
  const boards = canvas
    ? files(canvas)
        .filter((name) => name.startsWith(prefix) && name.endsWith(planches.extension))
        .map((name) => name.slice(0, -planches.extension.length))
    : []
  const planchesVues = Boolean(canvas && existsSync(canvas))
  const boardName = (name) => planches.aliases[name] ?? name
  const boardsOf = (name) => [
    `${prefix}${boardName(name)}`,
    `${master}${name}`,
    `${master}${boardName(name)}`,
  ]
  const hasBoard = (name) => boardsOf(name).some((board) => boards.includes(board))
  // A file of the app's folder with neither story nor board is a screen's block.
  const onBoard = (name) =>
    planchesVues
      ? hasBoard(name)
      : base
        ? !base.horsDesignSystem.includes(`${APP_UI}/${name}.tsx`)
        : false
  const horsDesignSystem = app
    .filter((name) => !hasStory(root, APP_UI, name) && !onBoard(name))
    .map((name) => `${APP_UI}/${name}.tsx`)
    .sort()
  const appComponents = app.filter((name) => !horsDesignSystem.includes(`${APP_UI}/${name}.tsx`))
  const components = [...new Set([...site, ...appComponents])].sort()
  const contract =
    folders.contract && existsSync(join(root, folders.contract))
      ? read(join(root, folders.contract))
      : undefined
  const histoiresManquantes = [
    ...site.filter((name) => !hasStory(root, SITE_UI, name)).map((name) => `site:${name}`),
    ...appComponents.filter((name) => !hasStory(root, APP_UI, name)).map((name) => `app:${name}`),
  ].sort()
  const covered = new Set(components.flatMap((name) => [boardName(name), name]))
  const kitVu = Boolean(kitFiles)
  const sources = walk(root, 'src')
  const underKit = underKitOf(root)
  const propresSousLeKit = kitFiles
    ? sources.filter((path) => underKit(path) && !kitFiles.has(path)).sort()
    : (base?.propresSousLeKit ?? [])
  const owned = (path) => !underKit(path) || propresSousLeKit.includes(path)
  const defined = new RegExp(`\\.${escapeRegExp(classes.prefix)}[a-z0-9]`, 'g')
  const classesVsHorsDs = {}
  const classesVsEmployees = {}
  const balisesStylees = {}
  for (const path of sources) {
    if (!owned(path)) continue
    if (path.endsWith('.css') && path !== classes.stylesheet) {
      const count = (read(join(root, path)).match(defined) ?? []).length
      if (count) classesVsHorsDs[path] = count
    }
    if (
      path.endsWith('.tsx') &&
      !path.startsWith(`${SITE_UI}/`) &&
      !path.endsWith('.stories.tsx')
    ) {
      const { vs, tags } = scanTsx(read(join(root, path)), path, classes.prefix)
      if (vs) classesVsEmployees[path] = vs
      if (tags) balisesStylees[path] = tags
    }
  }
  return {
    planchesVues,
    planchesManquantes: planchesVues
      ? components.filter(
          (name) => !hasBoard(name) && !boardsOf(name).some((board) => inProgress.has(board)),
        )
      : [],
    histoiresManquantes,
    // Without a contract file in the settings, no contract is asked for.
    contratsManquants:
      contract === undefined
        ? []
        : components.filter((name) => !new RegExp(`\\b${name}Contract\\b`).test(contract)),
    horsDesignSystem,
    planchesOrphelines: planchesVues
      ? boards
          .filter((board) => {
            const name = bare(board)
            return !foundations.has(name) && !covered.has(name) && !inProgress.has(board)
          })
          .sort()
      : [],
    enCoursExpirees: planchesVues
      ? enCours
          .filter((entry) => entry.jusqua < today)
          .map((entry) => `${entry.planche} (session ${entry.session}, jusqu’au ${entry.jusqua})`)
      : [],
    // A line with nothing left to cover: its board is there with its component, or is a
    // foundation's (tokens: no component to wait for).
    enCoursSansObjet: planchesVues
      ? active
          .filter((entry) => {
            const name = bare(entry.planche)
            return boards.includes(entry.planche) && (covered.has(name) || foundations.has(name))
          })
          .map((entry) => entry.planche)
      : [],
    kitVu,
    propresSousLeKit,
    classesVsHorsDs,
    classesVsEmployees,
    balisesStylees,
  }
}

const LISTS = {
  planchesManquantes: 'planche manquante',
  histoiresManquantes: 'histoire Storybook manquante',
  contratsManquants: 'contrat manquant',
  horsDesignSystem: 'fichier hors du design system dans les composants',
  planchesOrphelines: 'planche sans composant',
}
const COUNTS = {
  classesVsHorsDs: 'classes du design system hors de sa feuille de style',
  classesVsEmployees: 'classes du design system employées hors des composants',
  balisesStylees: 'balises stylées hors des composants',
}
const BOARD_LISTS = new Set(['planchesManquantes', 'planchesOrphelines'])

/**
 * The ratchet: what is new or worse (it fails), what got better (to lower in the file).
 * Without the canvas, the boards' lists are left as they are.
 * @param {any} base
 * @param {any} now
 * @param {(path: string) => boolean} [exists] is a path still on the disk (moves are not followed
 *   without it)
 */
export function compare(base, now, exists) {
  const nouveaux = []
  const aAbaisser = []
  for (const [key, label] of Object.entries(LISTS)) {
    if (BOARD_LISTS.has(key) && !now.planchesVues) continue
    for (const item of now[key]) if (!base[key].includes(item)) nouveaux.push(`${label} : ${item}`)
    for (const item of base[key]) if (!now[key].includes(item)) aAbaisser.push(`${label} : ${item}`)
  }
  for (const [key, label] of Object.entries(COUNTS)) {
    // A file moved with its count follows its entry: the old path gone from the disk, the new one
    // with the same name and no more than the old one permitted (LabelPage.tsx, lot 12).
    const movedTo = new Map()
    for (const [from, was] of Object.entries(base[key])) {
      if (from in now[key] || (exists?.(from) ?? true)) continue
      const to = Object.keys(now[key]).find(
        (path) =>
          !(path in base[key]) &&
          !movedTo.has(path) &&
          basename(path) === basename(from) &&
          now[key][path] <= was,
      )
      if (to) movedTo.set(to, from)
    }
    const movedFrom = new Set(movedTo.values())
    for (const [to, from] of movedTo)
      aAbaisser.push(
        `${label}, fichier déplacé : ${from} → ${to} (${String(now[key][to])}, ${String(base[key][from])} permis)`,
      )
    const paths = [...new Set([...Object.keys(base[key]), ...Object.keys(now[key])])].sort()
    for (const path of paths) {
      if (movedTo.has(path) || movedFrom.has(path)) continue
      const was = base[key][path] ?? 0
      const is = now[key][path] ?? 0
      if (is > was) nouveaux.push(`${label} : ${path} (${String(is)}, ${String(was)} permis)`)
      else if (is < was) aAbaisser.push(`${label} : ${path} (${String(is)}, ${String(was)} permis)`)
    }
  }
  if (now.planchesVues) {
    for (const entry of now.enCoursExpirees ?? [])
      nouveaux.push(
        `planche en cours expirée : ${entry} : finir son composant (la ligne ne se prolonge pas)`,
      )
    for (const board of now.enCoursSansObjet ?? [])
      aAbaisser.push(`planche en cours à retirer : ${board} (planche et composant présents)`)
  }
  // Not a fault: the list CI reads in place of the kit's clone, kept in step on the Mac.
  if (now.kitVu) {
    const was = base.propresSousLeKit ?? []
    for (const path of now.propresSousLeKit)
      if (!was.includes(path))
        aAbaisser.push(`fichier du site sous un motif du kit, à noter : ${path}`)
    for (const path of was)
      if (!now.propresSousLeKit.includes(path))
        aAbaisser.push(`fichier du site sous un motif du kit, à retirer : ${path}`)
  }
  return { nouveaux, aAbaisser }
}

/**
 * The kit's files at the version noted in .starter.json: SITE_STARTER_REPOSITORY, else the kit's
 * clone beside the main checkout. Absent (CI) or without that version: undefined.
 */
function kitFilesOf(root) {
  const common = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
    cwd: root,
    encoding: 'utf8',
  }).stdout.trim()
  const clone =
    process.env.SITE_STARTER_REPOSITORY ?? join(dirname(dirname(common)), 'site-starter')
  const { version } = JSON.parse(read(join(root, '.starter.json')))
  if (!existsSync(clone) || !version) return undefined
  const tree = spawnSync('git', ['ls-tree', '-r', '--name-only', version], {
    cwd: clone,
    encoding: 'utf8',
  })
  return tree.status === 0 ? new Set(tree.stdout.split('\n').filter(Boolean)) : undefined
}

// The command line.
/* node:coverage disable */
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const root = process.cwd()
  const settings = requireSettings(root)
  const { guard } = settings
  const list = { file: guard.inProgress, prefix: settings.boards.prefix }
  const file = join(root, guard.ratchet)
  if (!existsSync(file)) {
    console.error(
      `${guard.ratchet} absent : écrire {} dedans, puis node scripts/design-system/garde.mjs --ecrire note l'existant.`,
    )
    process.exit(2)
  }
  const base = JSON.parse(read(file))
  for (const key of Object.keys(LISTS)) base[key] ??= []
  for (const key of Object.keys(COUNTS)) base[key] ??= {}
  const listed = join(root, guard.inProgress)
  const enCours = existsSync(listed) ? checkInProgress(JSON.parse(read(listed)), list) : []
  // The canvas: where the site's module says (a pinned copy of its mockups); none without it.
  const canvas = (await siteModule(root, settings)).canvas?.(root)
  const now = measure({ root, settings, canvas, kitFiles: kitFilesOf(root), base, enCours })
  for (const entry of enCours)
    console.log(
      `Planche en cours : ${entry.planche} (session ${entry.session}, jusqu’au ${entry.jusqua}) : ${entry.raison}`,
    )
  const { nouveaux, aAbaisser } = compare(base, now, (path) => existsSync(join(root, path)))
  nouveaux.push(...extended(enCours, historyOnMain(root, guard.inProgress, list.prefix)))
  if (!now.planchesVues)
    console.log(
      `Canevas absent${canvas ? ` (${relative(root, canvas)})` : ''} : planches non vérifiées.`,
    )
  if (!now.kitVu)
    console.log(
      'Clone du kit absent : fichiers du site sous les motifs du kit lus dans le cliquet.',
    )
  if (process.argv.includes('--ecrire')) {
    if (nouveaux.length) {
      console.error(
        `Rien d'écrit : le cliquet ne remonte jamais.\n${nouveaux.map((line) => `  ✗ ${line}`).join('\n')}`,
      )
      process.exit(1)
    }
    // The boards in progress have their own list (`guard.inProgress`), never the ratchet.
    const next = { ...now, planchesVues: true, kitVu: true }
    delete next.enCoursExpirees
    delete next.enCoursSansObjet
    if (!now.planchesVues) for (const key of BOARD_LISTS) next[key] = base[key]
    if (!now.kitVu) next.propresSousLeKit = base.propresSousLeKit ?? []
    const prettier = await import('prettier')
    const options = (await prettier.resolveConfig(file)) ?? {}
    writeFileSync(file, await prettier.format(JSON.stringify(next), { ...options, filepath: file }))
    console.log(
      `${basename(file)} abaissé : ${String(aAbaisser.length)} amélioration(s) retenue(s).`,
    )
    // Another ratchet of the site lowered in the same gesture (an app's own rule), if it has one.
    if (!guard.alsoWrite) process.exit(0)
    const [program = 'node', ...args] = guard.alsoWrite.command
    const also = spawnSync(program, args, {
      cwd: join(root, guard.alsoWrite.cwd),
      stdio: 'inherit',
    })
    process.exit(also.status ?? 1)
  }
  for (const line of nouveaux) console.error(`  ✗ ${line}`)
  for (const line of aAbaisser) console.error(`  ↓ ${line}`)
  if (nouveaux.length)
    console.error(
      `\nGardien du design system : ${String(nouveaux.length)} nouveauté(s) hors du design system. Utiliser ses composants, ou créer le composant avec sa planche, son histoire et son contrat.`,
    )
  if (aAbaisser.length)
    console.error(
      `\nMieux qu'avant : node scripts/design-system/garde.mjs --ecrire abaisse le cliquet (il ne remonte jamais).`,
    )
  if (nouveaux.length || aAbaisser.length) process.exit(1)
  console.log('Gardien du design system : rien de nouveau hors du design system.')
}
/* node:coverage enable */
