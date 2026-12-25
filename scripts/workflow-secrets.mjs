#!/usr/bin/env node
// Checks (default) or writes (--ecrire) the site's own secrets in the deploy workflows, one by one,
// from site.config.json (deploy.requiredSecrets, optionalSecrets, productionOnlySecrets). Design:
// scripts/starter/workflow-secrets.mjs. Run after changing those lists:
//
//   node scripts/workflow-secrets.mjs            exit 1 and the files to rewrite when out of sync
//   node scripts/workflow-secrets.mjs --ecrire   rewrites them
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { outOfSync, withSiteSecrets } from './starter/workflow-secrets.mjs'

const write = process.argv.slice(2).includes('--ecrire')
const config = JSON.parse(readFileSync('site.config.json', 'utf8'))
const read = (path) => (existsSync(path) ? readFileSync(path, 'utf8') : null)
const stale = outOfSync(read, config)
if (!stale.length) {
  console.log('Workflows à jour : secrets du site nommés un par un.')
} else if (write) {
  for (const path of stale) {
    const text = read(path) ?? ''
    const next = withSiteSecrets(path, text, config)
    if (next === text) {
      console.error(`${path} : bloc des secrets du site introuvable (le reprendre du kit).`)
      process.exitCode = 1
    } else {
      writeFileSync(path, next)
      console.log(`${path} : secrets du site réécrits.`)
    }
  }
} else {
  console.error(
    [
      'Secrets du site désynchronisés de site.config.json dans :',
      ...stale.map((path) => `  - ${path}`),
      'Pour corriger : node scripts/workflow-secrets.mjs --ecrire',
    ].join('\n'),
  )
  process.exitCode = 1
}
