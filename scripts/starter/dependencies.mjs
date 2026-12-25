// npm dependencies the starter started or stopped declaring between two versions (radix-ui when shadcn moved to
// Base UI only). package.json is per-site, so an update never copies it: without this, a dependency
// the starter dropped would stay declared in every site, installed for nothing.
//
// A dependency goes from the site's package.json only when the site still declares it at the version
// the starter had, and no file of the site still imports it; otherwise it stays, and is reported.

const SECTIONS = ['dependencies', 'devDependencies']

/** Text files where an import of a package can be written. */
export const SOURCE = /\.(?:[cm]?[jt]sx?|css|scss|mdx?|vue|svelte|astro)$/

/** { name: version } of both sections of a package.json, or {} when there is none. */
function declared(json) {
  if (!json) return {}
  const parsed = JSON.parse(json.toString('utf8'))
  return Object.fromEntries(SECTIONS.flatMap((section) => Object.entries(parsed[section] ?? {})))
}

/**
 * The dependencies the starter declared at `before` and no longer at `after`, that the site still
 * declares: `same` when the site's version is the starter's old one, `changed` otherwise.
 */
export function droppedByStarter(before, after, site) {
  const old = declared(before)
  const now = declared(after)
  const ours = declared(site)
  return Object.keys(old)
    .filter((name) => !(name in now) && name in ours)
    .map((name) => ({ name, same: ours[name] === old[name] }))
}

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Whether `source` imports `name` or one of its subpaths ('radix-ui', "radix-ui/x", …). */
export function imports(source, name) {
  return new RegExp(`(['"\`])${escape(name)}(?:\\1|/)`).test(source)
}

/** The site's package.json without `names`, in the same two-space layout (prettier's). */
export function withoutDependencies(json, names) {
  const parsed = JSON.parse(json.toString('utf8'))
  for (const section of SECTIONS)
    if (parsed[section]) for (const name of names) delete parsed[section][name]
  return `${JSON.stringify(parsed, null, 2)}\n`
}

/**
 * The dependencies the starter declares at `after` and did not at `before`, that the site does not
 * declare yet, each with the starter's version and section (relevé par la 77, 6 décembre 2026:
 * an update removed a dependency the starter dropped, but never added one it added).
 * @returns {{ name: string, version: string, section: string }[]}
 */
export function addedByStarter(before, after, site) {
  const old = declared(before)
  const ours = declared(site)
  const parsed = after ? JSON.parse(after.toString('utf8')) : {}
  return SECTIONS.flatMap((section) =>
    Object.entries(parsed[section] ?? {})
      .filter(([name]) => !(name in old) && !(name in ours))
      .map(([name, version]) => ({ name, version: String(version), section })),
  )
}

/** The site's package.json with `added`, each in its section, its keys in order (as pnpm writes them). */
export function withDependencies(json, added) {
  const parsed = JSON.parse(json.toString('utf8'))
  for (const { name, version, section } of added) {
    const entries = { ...(parsed[section] ?? {}), [name]: version }
    parsed[section] = Object.fromEntries(
      Object.entries(entries).sort(([a], [b]) => a.localeCompare(b)),
    )
  }
  return `${JSON.stringify(parsed, null, 2)}\n`
}
