// Refonte du kit, morceau K2e (spec 2026-12-23-refonte-du-kit du cadrage) : le contrat entre le site
// et ses clients (packages/contract, K4) est au kit, alors que packages/** est au site. Un site qui
// garde son propre starter.json (le manifeste de ses propres briques, lu par ses contrôles) y reçoit
// la même exception que celui du kit, juste après packages/**, à son retrait près. Rejouable : un
// manifeste qui l'a déjà, ou sans packages/**, est laissé.

export const why =
  'le starter.json du site reçoit l’exception !packages/contract/** (le contrat est au kit)'

export function run(site) {
  const text = site.read('starter.json')
  if (text === null || text.includes('"!packages/contract/**"')) return
  const line = /^([ \t]*)"packages\/\*\*"(,?)[ \t]*$/m.exec(text)
  if (!line) return
  const [whole, indent, comma] = line
  const exception = `${indent}"!packages/contract/**"${comma}`
  site.write('starter.json', text.replace(whole, `${indent}"packages/**",\n${exception}`))
}
