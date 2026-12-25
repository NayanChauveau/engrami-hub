/**
 * The performance measures of the release audit (pnpm audits --avec …), in one shape, so that one
 * report can merge them and compare them with the report of the release before. Pure: no file, no
 * network.
 *
 * A measure file (one per source: base de données, requêtes des tests, paquet web, Lighthouse, and
 * whatever a site adds, its app for instance) is JSON:
 *
 *   { "source": "base", "title": "Base de données", "measuredAt": "2026-12-10T…Z",
 *     "metrics": [{ "id": "base.table.media.bytes", "label": "Table media",
 *                   "value": 81920, "unit": "bytes", "better": "lower" }],
 *     "findings": [{ "level": "attention", "text": "…" }],
 *     "notes": ["…"] }
 *
 * A metric id is stable from one release to the next: the comparison goes by id.
 */

export const UNITS = ['bytes', 'ms', 'score', 'count', 'ratio']
export const LEVELS = ['grave', 'attention', 'info']
/** A change under this share of the previous value is noise: « stable ». */
export const TOLERANCE = 0.1

/**
 * @typedef {{ id: string, label: string, value: number, unit: string, better: 'lower' | 'higher' }} Metric
 * @typedef {{ level: 'grave' | 'attention' | 'info', text: string }} Finding
 * @typedef {{ source: string, title: string, measuredAt: string, metrics: Metric[],
 *   findings: Finding[], notes?: string[] }} Measures
 * @typedef {{ date: string, commit: string, sources: Measures[] }} Report
 */

/**
 * Everything wrong with a measure file, in words; empty when it is fine.
 * @param {unknown} value @param {string} name
 * @returns {string[]}
 */
export function problems(value, name) {
  const errors = []
  const file = /** @type {Partial<Measures>} */ (value ?? {})
  if (typeof file.source !== 'string' || !/^[a-z0-9-]+$/.test(file.source))
    errors.push(`${name} : « source » attendue (minuscules, chiffres, tirets).`)
  if (typeof file.title !== 'string' || file.title === '')
    errors.push(`${name} : « title » attendu.`)
  if (!Array.isArray(file.metrics)) errors.push(`${name} : « metrics » attendu (liste).`)
  if (!Array.isArray(file.findings)) errors.push(`${name} : « findings » attendu (liste).`)
  const seen = new Set()
  for (const metric of Array.isArray(file.metrics) ? file.metrics : []) {
    const where = `${name}, mesure ${JSON.stringify(metric?.id)}`
    if (typeof metric?.id !== 'string' || metric.id === '')
      errors.push(`${where} : « id » attendu.`)
    else if (seen.has(metric.id)) errors.push(`${where} : deux fois.`)
    else seen.add(metric.id)
    if (typeof metric?.label !== 'string') errors.push(`${where} : « label » attendu.`)
    if (typeof metric?.value !== 'number' || !Number.isFinite(metric.value))
      errors.push(`${where} : « value » doit être un nombre.`)
    if (!UNITS.includes(metric?.unit)) errors.push(`${where} : « unit » parmi ${UNITS.join(', ')}.`)
    if (metric?.better !== 'lower' && metric?.better !== 'higher')
      errors.push(`${where} : « better » vaut lower ou higher.`)
  }
  for (const finding of Array.isArray(file.findings) ? file.findings : [])
    if (!LEVELS.includes(finding?.level) || typeof finding?.text !== 'string')
      errors.push(
        `${name} : constat ${JSON.stringify(finding)} invalide (level parmi ${LEVELS.join(', ')}).`,
      )
  return errors
}

/**
 * Every measure file of a folder, checked and merged: the report's `perf` part. A file that is
 * not JSON, not in shape, or a source measured twice is refused, with its reason.
 * @param {{ name: string, content: string }[]} files
 * @param {{ date: string, commit: string }} at
 * @returns {{ report: Report, errors: string[] }}
 */
export function collect(files, { date, commit }) {
  const errors = []
  const sources = []
  for (const { name, content } of files.toSorted((a, b) => a.name.localeCompare(b.name))) {
    let value
    try {
      value = JSON.parse(content)
    } catch {
      errors.push(`${name} : JSON illisible.`)
      continue
    }
    const wrong = problems(value, name)
    if (wrong.length) errors.push(...wrong)
    else if (sources.some((source) => source.source === value.source))
      errors.push(`${name} : la source « ${value.source} » est déjà mesurée par un autre fichier.`)
    else sources.push(withEmptySizes(value))
  }
  return { report: { date, commit, sources }, errors }
}

/**
 * A size measured at 0 bytes is a measure that did not happen, never a good one (repasse des
 * outils, morceau 2, 14 December 2026: the app's Android JavaScript read 0 bytes two releases in a
 * row, and the report said « ok »). Each such metric adds a grave finding to its source.
 * @param {Measures} source
 * @returns {Measures}
 */
export function withEmptySizes(source) {
  const empty = source.metrics.filter((metric) => metric.unit === 'bytes' && metric.value === 0)
  if (!empty.length) return source
  return {
    ...source,
    findings: [
      ...source.findings,
      ...empty.map((metric) => ({
        level: /** @type {const} */ ('grave'),
        text: `${metric.label} : 0 octet, une mesure qui n’a pas eu lieu.`,
      })),
    ],
  }
}

/**
 * The grave findings of the measures, by source: what « À traiter d’abord » says and what fails
 * `pnpm audits`, like a tool in failure (they were only in the measures' own section until
 * 14 December 2026).
 * @param {Report | null | undefined} report
 * @returns {{ title: string, text: string }[]}
 */
export const graveFindings = (report) =>
  (report?.sources ?? []).flatMap((source) =>
    source.findings
      .filter((finding) => finding.level === 'grave')
      .map((finding) => ({ title: source.title, text: finding.text })),
  )

/**
 * @param {string} source @param {string} title
 * @param {{ metrics?: Metric[], findings?: Finding[], notes?: string[], now?: Date }} [content]
 * @returns {Measures}
 */
export function measures(
  source,
  title,
  { metrics = [], findings = [], notes = [], now = new Date() } = {},
) {
  return { source, title, measuredAt: now.toISOString(), metrics, findings, notes }
}

/**
 * How each metric moved since the report before.
 * @param {Metric[]} current @param {Metric[] | undefined} previous
 * @returns {{ metric: Metric, before: number | null, change: number | null,
 *   verdict: 'nouveau' | 'mieux' | 'pire' | 'stable' }[]}
 */
export function compare(current, previous, tolerance = TOLERANCE) {
  const before = new Map((previous ?? []).map((metric) => [metric.id, metric.value]))
  return current.map((metric) => {
    const old = before.get(metric.id)
    if (old === undefined) return { metric, before: null, change: null, verdict: 'nouveau' }
    const change =
      old === 0 ? (metric.value === 0 ? 0 : Infinity) : (metric.value - old) / Math.abs(old)
    // Scores move by points, not by share: 0.95 -> 0.9 is five points.
    const moved =
      metric.unit === 'score' ? Math.abs(metric.value - old) >= 0.05 : Math.abs(change) >= tolerance
    if (!moved) return { metric, before: old, change, verdict: 'stable' }
    const up = metric.value > old
    return {
      metric,
      before: old,
      change,
      verdict: up === (metric.better === 'higher') ? 'mieux' : 'pire',
    }
  })
}

/** @param {number} value @param {string} unit */
export function format(value, unit) {
  const number = (n, digits = 0) =>
    n.toLocaleString('fr-FR', { maximumFractionDigits: digits, minimumFractionDigits: digits })
  if (unit === 'bytes') {
    if (value >= 1024 * 1024) return `${number(value / 1024 / 1024, 1)} Mo`
    if (value >= 1024) return `${number(value / 1024, 0)} Ko`
    return `${number(value)} o`
  }
  if (unit === 'ms') return value >= 1000 ? `${number(value / 1000, 2)} s` : `${number(value)} ms`
  if (unit === 'score') return `${number(value * 100)}/100`
  if (unit === 'ratio') return number(value, 3)
  return number(value)
}

/** @param {number | null} change @param {string} unit @param {number | null} before @param {number} value */
function changeText(change, unit, before, value) {
  if (change === null || before === null) return 'nouveau'
  if (unit === 'score') {
    const points = Math.round((value - before) * 100)
    return `${points > 0 ? '+' : ''}${points} pts`
  }
  if (!Number.isFinite(change)) return 'était 0'
  const percent = Math.round(change * 100)
  return `${percent > 0 ? '+' : ''}${percent} %`
}

const cell = (text) => String(text).replaceAll('|', '\\|').replaceAll('\n', ' ')

/**
 * The report, in Markdown: what got worse first, then each source with its findings.
 * @param {Report} report @param {Report | null} previous
 */
export function render(report, previous) {
  const before = new Map((previous?.sources ?? []).map((source) => [source.source, source]))
  const compared = report.sources.map((source) => ({
    source,
    rows: compare(source.metrics, before.get(source.source)?.metrics),
  }))
  const worse = compared.flatMap(({ source, rows }) =>
    rows.filter((row) => row.verdict === 'pire').map((row) => ({ source, ...row })),
  )
  const grave = report.sources.flatMap((source) =>
    source.findings
      .filter((finding) => finding.level === 'grave')
      .map((finding) => ({ source, finding })),
  )
  const lines = [
    `# Audit de la base de données et des performances (${report.date})`,
    '',
    `Commit mesuré : \`${report.commit}\`. ${
      previous
        ? `Comparé au rapport du ${previous.date} (\`${previous.commit}\`).`
        : 'Premier rapport : rien à comparer.'
    }`,
    '',
    '## En bref',
    '',
    `- ${grave.length} constat(s) grave(s), ${worse.length} mesure(s) en recul depuis le rapport précédent.`,
    ...grave.map(({ source, finding }) => `- **${source.title}** : ${finding.text}`),
    '',
  ]
  if (worse.length) {
    lines.push(
      '## Ce qui a reculé',
      '',
      '| Source | Mesure | Avant | Maintenant | Écart |',
      '| --- | --- | --- | --- | --- |',
    )
    for (const row of worse)
      lines.push(
        `| ${cell(row.source.title)} | ${cell(row.metric.label)} | ${format(row.before ?? 0, row.metric.unit)} | ${format(row.metric.value, row.metric.unit)} | ${changeText(row.change, row.metric.unit, row.before, row.metric.value)} |`,
      )
    lines.push('')
  }
  const missing = [...before.keys()].filter(
    (name) => !report.sources.some((s) => s.source === name),
  )
  if (missing.length)
    lines.push(`Sources du rapport précédent absentes cette fois : ${missing.join(', ')}.`, '')
  for (const { source, rows } of compared) {
    lines.push(`## ${source.title}`, '')
    for (const level of LEVELS)
      for (const finding of source.findings.filter((f) => f.level === level))
        lines.push(
          `- ${level === 'grave' ? '**Grave** : ' : level === 'attention' ? 'À regarder : ' : ''}${finding.text}`,
        )
    if (source.findings.length) lines.push('')
    if (rows.length) {
      lines.push('| Mesure | Valeur | Avant | Écart |', '| --- | --- | --- | --- |')
      for (const row of rows)
        lines.push(
          `| ${cell(row.metric.label)} | ${format(row.metric.value, row.metric.unit)} | ${row.before === null ? '—' : format(row.before, row.metric.unit)} | ${row.verdict === 'pire' ? '**' : ''}${changeText(row.change, row.metric.unit, row.before, row.metric.value)}${row.verdict === 'pire' ? '**' : ''} |`,
        )
      lines.push('')
    }
    for (const note of source.notes ?? []) lines.push(`> ${note}`, '')
  }
  return lines.join('\n')
}
