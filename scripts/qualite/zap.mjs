#!/usr/bin/env node
/**
 * OWASP ZAP, passive scan of the site built for production on this machine (nœud zap-passif):
 * security headers, content policy, cookies, error pages. Never the production server.
 *
 *   node scripts/qualite/zap.mjs --url http://localhost:3000            a site already started
 *                                                                        (pnpm build && pnpm start)
 *   … --avant <previous zap.json>                                        what is new since then
 *   … --racine <folder>, --json <path>
 *
 * The audits only (`pnpm audits`, the release's day): it needs the production build, Docker and a
 * 1.5 GB image, so neither the pre-lot nor CI runs it. ZAP's baseline (zap-baseline.py: a short
 * crawl, passive rules only, nothing sent but ordinary page loads). A HIGH alert fails; the others
 * go to the security audit's report, new ones first.
 */
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { absent, enterRoot, option, run, versionOf, writeMeasure } from './outils.mjs'

/** Pinned: ZAP 2.16.1, its digest (6 December 2026). */
export const IMAGE =
  'ghcr.io/zaproxy/zaproxy:2.16.1@sha256:7840969c7c9fead565bf9734b12f49f6886db90b1d35b1f74d79710bbd081dab'
export const RISKS = ['info', 'faible', 'moyen', 'haut']

/** The URL as the container sees it: the machine's localhost is host.docker.internal. */
export const fromContainer = (url) =>
  url.replace(/^(https?:\/\/)(localhost|127\.0\.0\.1|\[::1\])(?=[:/]|$)/, '$1host.docker.internal')

/** @typedef {{ id: string, nom: string, risque: string, niveau: number, pages: string[] }} Alert */

/**
 * The alerts of a ZAP JSON report, the worst first.
 * @param {{ site?: { alerts?: { pluginid: string, alert?: string, name?: string, riskcode: string, count?: string, instances?: { uri: string }[] }[] }[] }} report
 * @returns {Alert[]}
 */
export function alerts(report) {
  /** @type {Map<string, Alert>} */
  const out = new Map()
  for (const site of report.site ?? [])
    for (const alert of site.alerts ?? []) {
      const known = out.get(alert.pluginid)
      const uris = (alert.instances ?? []).map((instance) => instance.uri)
      out.set(alert.pluginid, {
        id: alert.pluginid,
        nom: alert.alert ?? alert.name ?? alert.pluginid,
        risque: RISKS[Number(alert.riskcode)] ?? 'info',
        niveau: Number(alert.riskcode) || 0,
        pages: [...new Set([...(known?.pages ?? []), ...uris])].sort(),
      })
    }
  return [...out.values()].sort((a, b) => b.niveau - a.niveau || a.id.localeCompare(b.id))
}

/**
 * The alerts absent from the previous report (by rule).
 * @param {Alert[]} now @param {Alert[]} before
 */
export const added = (now, before) => {
  const known = new Set(before.map((alert) => alert.id))
  return now.filter((alert) => !known.has(alert.id))
}

// The command line, run by the proofs in a child process.
/* node:coverage disable */
function main(argv) {
  const url = option(argv, '--url')
  enterRoot(argv)
  if (!url) {
    console.error(
      '--url manquant : le site construit et lancé ici (pnpm build && pnpm start), jamais la production.',
    )
    return 2
  }
  if (!versionOf('docker')) return absent('docker', 'ZAP tourne dans son image', argv)
  const work = mkdtempSync(join(tmpdir(), 'zap-'))
  try {
    const done = run('docker', [
      'run',
      '--rm',
      '-v',
      `${work}:/zap/wrk:rw`,
      IMAGE,
      'zap-baseline.py',
      '-t',
      fromContainer(url),
      '-J',
      'zap.json',
      '-m',
      '1',
      '-I',
    ])
    const file = join(work, 'zap.json')
    if (!existsSync(file)) {
      console.error(
        `ZAP n'a pas produit de rapport (${String(done.status)}) : ${`${done.stdout}${done.stderr}`.trim().split('\n').slice(-5).join('\n')}`,
      )
      return 2
    }
    const now = alerts(JSON.parse(readFileSync(file, 'utf8')))
    const previous = option(argv, '--avant')
    const before =
      previous && existsSync(previous)
        ? (JSON.parse(readFileSync(previous, 'utf8')).constats ?? [])
        : null
    const fresh = before ? added(now, before) : now
    const high = now.filter((alert) => alert.niveau >= 3)
    writeMeasure(option(argv, '--json'), {
      outil: 'zap',
      ok: high.length === 0,
      chiffres: {
        alertes: now.length,
        hautes: high.length,
        moyennes: now.filter((alert) => alert.niveau === 2).length,
        ...(before ? { nouvelles: fresh.length } : {}),
      },
      constats: now,
    })
    for (const alert of now)
      console[alert.niveau >= 3 ? 'error' : 'log'](
        `${alert.niveau >= 3 ? '✗' : '!'} ${alert.risque} ${alert.id} ${alert.nom} (${alert.pages.length} page(s))${before && fresh.includes(alert) ? ' — nouvelle' : ''}`,
      )
    console.log(
      `ZAP : ${now.length} alerte(s), dont ${high.length} haute(s)${before ? `, ${fresh.length} nouvelle(s) depuis la release précédente` : ''}.`,
    )
    return high.length ? 1 : 0
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  process.exit(main(process.argv.slice(2)))
/* node:coverage enable */
