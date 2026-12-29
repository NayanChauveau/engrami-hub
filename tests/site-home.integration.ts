import { passwordLogin, totpLogin } from './support/admin-session'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { getPayload } from 'payload'
import config from '../src/payload.config'
import { messages } from '../src/site/messages'
import { fillEmptyLegalPages, legalPlaceholders } from '../src/site/legal-placeholders'
import {
  engramiLegalTexts,
  legalRichText,
  replacePlaceholderLegalPages,
} from '../src/site/legal-texts'
import { legalPath } from '../src/core/i18n/legal'
import { site } from '../src/core/site'
import { untilServerReads } from './support/maintenance'

// Engrami's home and public frame (perSite in starter.json, as its home is): tests/run.mjs runs it
// after the kit's tests/public-site.integration.ts, on the same production build. The home is
// written in code (src/site/home-content.ts), not read from the `site-content` global; the
// maintenance page is drawn in the site's frame (src/site/slots/MaintenancePage.tsx); the legal
// pages hold Engrami's texts (src/site/legal-texts.ts).

/** The page's text without its tags (a sentence may span several elements). */
const visible = (html: string) =>
  html
    .replace(/<script\b[\s\S]*?<\/script>/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')

if (!new URL(process.env['DATABASE_URL'] || '').pathname.endsWith('_test'))
  throw new Error('Une base isolée finissant par _test est requise.')
const origin = process.env['TEST_ORIGIN'] || 'http://localhost:3201'
const payload = await getPayload({ config })
try {
  const password = randomBytes(24).toString('hex')
  const account = await payload.create({
    collection: 'users',
    data: {
      email: `home-${randomBytes(6).toString('hex')}@example.test`,
      name: 'Test accueil',
      role: 'admin',
      password,
    },
  })
  const user = { ...account, collection: 'users' as const }
  const options = { overrideAccess: false, user }
  // Saved from this process: the server keeps its reading of the settings a few seconds
  // (src/core/http/site-settings-cache.ts), so wait until it shows the new box.
  const maintenance = async (on: boolean) => {
    await payload.updateGlobal({ ...options, slug: 'site-settings', data: { maintenance: on } })
    await untilServerReads(origin, on)
  }
  const read = async (path: string, cookie?: string) =>
    (await fetch(origin + path, cookie ? { headers: { Cookie: cookie } } : {})).text()

  // The migrations already wrote the site's legal texts into the empty pages: the seed's
  // placeholders never overwrite them.
  assert.equal(await fillEmptyLegalPages(payload), false)
  // legal texts: the starter's placeholder is replaced, an edited page is left alone.
  await payload.updateGlobal({
    ...options,
    slug: 'legal-pages',
    locale: 'fr',
    data: {
      privacy: { title: 'Confidentialité modifiée', body: legalRichText(['Texte modifié.']) },
    },
  })
  await payload.updateGlobal({
    ...options,
    slug: 'legal-pages',
    locale: 'en',
    data: {
      terms: {
        title: legalPlaceholders.en.terms.title,
        body: legalRichText(legalPlaceholders.en.terms.body),
        // One version for both languages (the field is not localized).
        version: '2026-11-30',
      },
    },
  })
  assert.deepEqual(await replacePlaceholderLegalPages(payload), ['en:terms'])
  assert.deepEqual(await replacePlaceholderLegalPages(payload), [], 'once only')

  // Maintenance: the opening page in the site's frame, without the account entry (no session is
  // read); administrators see the real home.
  await maintenance(true)
  const visitor = await read('/fr')
  assert.ok(visitor.includes(messages.fr.maintenanceTitle), 'Page de maintenance')
  assert.ok(!visible(visitor).includes('Vos decks Anki, toujours à jour.'), 'Accueil masqué')
  assert.equal(visitor.match(/<header/g)?.length, 1, 'En-tête commun sur la page de maintenance')
  assert.equal(visitor.match(/<footer/g)?.length, 1, 'Pied de page commun')
  assert.equal(visitor.match(/<main/g)?.length, 1, 'Un seul <main>')
  assert.ok(!visitor.includes('href="/fr/compte/connexion"'), 'Pas d’entrée de compte')
  const passwordOnly = await passwordLogin(origin, account.email, password)
  assert.ok(!visible(await read('/fr', passwordOnly)).includes('Vos decks Anki, toujours à jour.'))
  const adminCookie = (await totpLogin(origin, account.email, password)).cookie
  const adminView = await read('/fr', adminCookie)
  assert.ok(visible(adminView).includes('Vos decks Anki, toujours à jour.'), 'Site réel')
  assert.equal(adminView.match(/<header/g)?.length, 1, 'En-tête commun pour l’administrateur')
  // An administrator is not a visitor: the header offers the visitor sign-in.
  assert.ok(adminView.includes('href="/fr/compte/connexion"'), 'Connexion pour un administrateur')
  await maintenance(false)

  // The home, in each language.
  const fr = await read('/fr')
  const en = await read('/en')
  {
    const text = visible(fr)
    for (const expected of [
      'Gratuit et open source',
      'Vos decks Anki, toujours à jour.',
      'Parcourir les decks',
      'Comment ça marche',
      'Trouvez un deck',
      'Connectez Anki, une fois',
      'Suivez, c’est tout',
      'Decks récents',
      'Pour les auteurs',
      'Votre deck vit dans un dépôt GitHub',
      'NayanChauveau/engrami/action@v0',
      'Le template',
    ])
      assert.ok(text.includes(expected), `/fr : ${expected}`)
    assert.ok(!text.includes('cartes'), 'l’accueil dit « notes »')
    assert.ok(text.includes('Publier le premier deck'), 'invitation à publier')
    assert.ok(fr.includes('href="/fr/decks"'), 'Parcourir les decks')
    assert.ok(fr.includes('href="/fr/guide/publier-avec-github"'), 'Publier un deck')
    assert.ok(fr.includes('href="https://github.com/NayanChauveau/engrami-template"'))
    const english = visible(en)
    for (const expected of [
      'Free and open source',
      'Your Anki decks, always up to date.',
      'Browse decks',
      'How it works',
      'Find a deck',
      'Connect Anki, once',
      'Follow, that’s all',
      'Recent decks',
      'For authors',
      'Your deck lives in a GitHub repository',
      'NayanChauveau/engrami/action@v0',
      'Publish the first deck',
    ])
      assert.ok(english.includes(expected), `/en : ${expected}`)
    assert.ok(en.includes('href="/en/guide/publish-with-github"'))
  }
  // The home's metadata is in the code, under the name Engrami (not site-settings' name).
  const readMetadata = async (path: string) => {
    const response = await fetch(origin + path, { headers: { 'User-Agent': 'Twitterbot' } })
    assert.equal(response.status, 200)
    return response.text()
  }
  assert.match(
    await readMetadata('/en'),
    /<title>Engrami · Your Anki decks, always up to date\.<\/title>/,
  )
  const homePreview = await readMetadata('/fr')
  assert.match(homePreview, /<title>Engrami · Vos decks Anki, toujours à jour\.<\/title>/)
  assert.ok(homePreview.includes('Des decks maintenus comme du code'), 'description')
  assert.ok(homePreview.includes('property="og:site_name" content="Engrami"'))
  assert.ok(homePreview.includes(`rel="canonical" href="${origin}/fr"`))

  // The legal pages hold Engrami's texts.
  for (const locale of ['fr', 'en'] as const)
    for (const key of ['legalNotice', 'terms', 'privacy'] as const) {
      const path = legalPath(locale, key)
      const html = await read(path)
      const edited = locale === 'fr' && key === 'privacy'
      const texts = engramiLegalTexts[locale][key]
      const title = edited ? 'Confidentialité modifiée' : texts.title
      assert.ok(html.includes(`<h1>${title}</h1>`), path)
      // The contact address is never in the HTML (anti-spam): shown in two parts, joined into a
      // mailto: link in the browser (src/site/LegalRichText.tsx).
      const address = `bonjour@${site.identity.domain}`
      const shown = (texts.body[1] as string).replaceAll(
        address,
        `bonjour (${messages[locale].emailAt}) ${site.identity.domain}`,
      )
      assert.ok(
        edited ? html.includes('Texte modifié.') : html.replace(/<[^>]*>/g, '').includes(shown),
        `${path}: text`,
      )
      assert.ok(!html.includes(address), `${path}: no address in the HTML`)
      assert.ok(!html.includes('mailto:'), `${path}: no mailto link in the HTML`)
      if (key === 'terms') assert.ok(html.includes('2026-11-30'), `${path}: version shown`)
    }
  assert.ok(
    fr.includes('href="/fr/mentions-legales"') && en.includes('href="/en/privacy"'),
    'Pied de page relié aux pages légales',
  )
  console.log(
    'Vérifications réussies : accueil Engrami FR/EN, métadonnées, maintenance dans le cadre du site, textes légaux.',
  )
} finally {
  await payload.destroy()
}
