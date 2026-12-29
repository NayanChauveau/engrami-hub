import { expect, test, type Page } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import sharp from 'sharp'
import {
  accessibilityViolations,
  enrolTotp,
  guardEveryPage,
  lateFormState,
  signInAdmin,
} from './support'

guardEveryPage()

test('CSP : le site et l’administration envoient une politique avec nonce', async ({ request }) => {
  for (const path of ['/fr', '/en', '/admin/login']) {
    const response = await request.get(path)
    const policy = response.headers()['content-security-policy'] ?? ''
    expect(policy, path).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]{22,}'/)
    expect(policy, path).not.toMatch(/script-src[^;]*'unsafe-inline'/)
    const html = await response.text()
    const nonce = /'nonce-([^']+)'/.exec(policy)?.[1] ?? ''
    expect(html, `${path} : scripts de Next.js porteurs du nonce`).toContain(`nonce="${nonce}"`)
  }
})

for (const path of [
  '/fr',
  '/en',
  '/fr/conditions-generales-de-vente',
  '/en/privacy',
  '/fr/page-inexistante',
]) {
  test(`accessibilité WCAG 2.1 AA : ${path}`, async ({ page }) => {
    await page.goto(path)
    expect(await accessibilityViolations(page)).toEqual([])
  })
}

for (const path of ['/fr', '/fr/mentions-legales']) {
  test(`mobile 390 px sans débordement horizontal : ${path}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(path)
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBeLessThanOrEqual(0)
  })
}

const isDark = (page: Page) =>
  page.evaluate(() => document.documentElement.classList.contains('dark'))

test('mode sombre : script de thème dans <head>, avec le nonce, avant le contenu', async ({
  request,
}) => {
  const response = await request.get('/fr')
  const nonce =
    /'nonce-([^']+)'/.exec(response.headers()['content-security-policy'] ?? '')?.[1] ?? ''
  const html = await response.text()
  const script = html.search(
    new RegExp(
      `<script nonce="${nonce.replace(/[+/=]/g, '\\$&')}">\\(function\\(\\)\\{[^<]*"site-theme"`,
    ),
  )
  expect(script, 'script de thème porteur du nonce').toBeGreaterThan(-1)
  expect(script, 'avant <body>').toBeLessThan(html.indexOf('<body'))
})

test('mode sombre : système sombre, la page est sombre dès le chargement', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/fr', { waitUntil: 'commit' })
  await page.waitForSelector('body', { state: 'attached' })
  expect(await isDark(page)).toBe(true)
})

test('404 : rendue sur le serveur dans le layout public, sombre dès le chargement', async ({
  page,
  request,
}) => {
  const response = await request.get('/fr/page-inexistante')
  expect(response.status()).toBe(404)
  const html = await response.text()
  // Not Next's error shell, which skips the layout's <head> and draws the 404 only in the browser.
  expect(html).not.toContain('__next_error__')
  expect(html).toContain('<html lang="fr"')
  const script = html.indexOf('"site-theme"')
  expect(script, 'script de thème').toBeGreaterThan(-1)
  expect(script, 'avant <body>').toBeLessThan(html.indexOf('<body'))
  expect(html).toContain('Cette page est introuvable')
  // An internal link back home, never the external-link arrow; its own arrow is the kit's frame's
  // (tests/state-screen-parts.test.tsx), a site's frame drawing its own link from the parts.
  expect(html).not.toContain('↗')
  expect(html).toMatch(/<a [^>]*href="\/fr"/)

  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/fr/page-inexistante', { waitUntil: 'commit' })
  await page.waitForSelector('body', { state: 'attached' })
  expect(await isDark(page)).toBe(true)
  await page.waitForLoadState('networkidle')
  // Hydrated without a mismatch (the 404 response itself is not a page error).
  expect(errors.filter((text) => !text.includes('status of 404'))).toEqual([])
})

test('mode sombre : choix mémorisé après rechargement et navigation', async ({ page }) => {
  // Seen flaky by the detector of a site (7 December 2026: failed then passed on the same code).
  // The button is clicked once the page is hydrated (before, it has no handler: the click is
  // lost), and the class is waited for, never read once: after a reload or a navigation, React
  // and ThemeSync may set <html> in two steps (as in « changer de langue garde le thème »).
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/fr')
  await page.waitForLoadState('networkidle')
  const html = page.locator('html')
  const dark = /(^|\s)dark(\s|$)/
  const toggle = page.getByRole('button', { name: /^Thème :/ })
  await toggle.click() // système → clair
  await expect(page.getByRole('button', { name: 'Thème : clair' })).toBeVisible()
  await toggle.click() // clair → sombre
  await expect(page.getByRole('button', { name: 'Thème : sombre' })).toBeVisible()
  await expect(html).toHaveClass(dark)
  await page.reload()
  await expect(html).toHaveClass(dark)
  await page.getByRole('link', { name: 'Mentions légales' }).click()
  await expect(page).toHaveURL(/mentions-legales/)
  await expect(html).toHaveClass(dark)
})

test('mode sombre : changer de langue ne rend pas de <script> côté client', async ({ page }) => {
  // The language switch re-renders the [locale] root layout in the browser; React logs an error
  // when that render contains an executable <script> (it never runs on the client).
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  await page.goto('/fr')
  await page.getByRole('link', { name: /^EN/ }).click()
  await expect(page).toHaveURL(/\/en(\/|$)/)
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  expect(errors.filter((error) => /script tag/i.test(error))).toEqual([])
})

test('mode sombre : chargement puis changement de langue, sombre à chaque image', async ({
  page,
}) => {
  // Hydration must not apply the server's « system » snapshot over the stored choice, and the
  // language link (a full page load since 1b27641) must open the other language dark from its
  // very first frame: the boot script runs before paint, ThemeSync keeps it after hydration.
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/fr')
  await page.evaluate(() => {
    window.localStorage.setItem('site-theme', 'dark')
  })
  // One letter per image of each later document, from its first one: D dark, - light.
  await page.addInitScript(() => {
    const record = () => {
      const w = window as unknown as { themeFrames?: string }
      w.themeFrames =
        (w.themeFrames ?? '') + (document.documentElement.classList.contains('dark') ? 'D' : '-')
      requestAnimationFrame(record)
    }
    requestAnimationFrame(record)
  })
  await page.reload()
  await expect(page.getByRole('button', { name: 'Thème : sombre' })).toBeVisible()
  const frames = () =>
    page.evaluate(() => (window as unknown as { themeFrames: string }).themeFrames)
  expect(await frames(), 'images sans la classe dark').not.toContain('-')
  await page.getByRole('link', { name: /^EN/ }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await page.waitForTimeout(500)
  // The /en document's own record: several frames, all dark.
  expect(await frames()).toMatch(/^D{5,}$/)
})

for (const path of [
  '/fr',
  '/en',
  '/fr/conditions-generales-de-vente',
  '/en/privacy',
  '/fr/page-inexistante',
]) {
  test(`accessibilité WCAG 2.1 AA en sombre : ${path}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.goto(path)
    expect(await isDark(page)).toBe(true)
    expect(await accessibilityViolations(page)).toEqual([])
  })
}

test('mode sombre : à 390 px, le bouton de thème ne touche pas le sélecteur de langue', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/fr')
  const language = await page.getByRole('link', { name: /^EN/ }).boundingBox()
  const toggle = await page.getByRole('button', { name: /^Thème :/ }).boundingBox()
  expect(language && toggle).toBeTruthy()
  if (language && toggle) expect(toggle.x - (language.x + language.width)).toBeGreaterThanOrEqual(8)
})

test('mode sombre : l’administration n’a pas le thème du site', async ({ request }) => {
  const html = await (await request.get('/admin/login')).text()
  expect(html).not.toContain('site-theme')
})

test('invitation : connexion avec code TOTP, lien d’invitation, mot de passe puis enrôlement', async ({
  page,
  browser,
}) => {
  await signInAdmin(page)

  await page.goto('/admin/collections/users')
  await page.waitForLoadState('networkidle')
  const invitation = page.getByRole('region', { name: 'Inviter un administrateur' })
  await invitation.getByLabel('Email').fill('browser-invitee@example.test')
  await invitation.getByLabel('Nom').fill('Invitée navigateur')
  await invitation.getByRole('button', { name: 'Envoyer l’invitation' }).click()
  // Simulated email: the link is shown once, to be passed on by the administrator.
  const link = await invitation.getByLabel('Lien d’invitation').inputValue()
  expect(link).toMatch(/\/admin\/reset\/[a-f0-9]{40}$/)
  await expect(invitation.getByText('Ce lien ne sera plus affiché')).toBeVisible()
  // The list shows the name first, linked to the account, then the email (Users.defaultColumns).
  const invitee = page.getByRole('row').filter({ hasText: 'browser-invitee@example.test' })
  await expect(invitee.getByRole('link', { name: 'Invitée navigateur' })).toBeVisible()

  const context = await browser.newContext({ locale: 'fr-FR' })
  try {
    const invitee = await context.newPage()
    await invitee.goto(new URL(link).pathname)
    await invitee.waitForLoadState('networkidle')
    const password = randomBytes(18).toString('hex')
    await invitee.getByLabel('Nouveau mot de passe').fill(password)
    await invitee.getByLabel('Confirmez le mot de passe').fill(password)
    await invitee.getByRole('button', { name: 'Réinitialiser le mot de passe' }).click()
    await enrolTotp(invitee)
    // Back on the (spent) link page, which Payload shows as signed in; the dashboard opens.
    await invitee.goto('/admin')
    await expect(invitee).toHaveURL(/\/admin\/?$/)
    // The browser session now carries the second factor: private data is readable.
    const status = await invitee.evaluate(async () => {
      const response = await fetch('/api/users?limit=1', { credentials: 'include' })
      return response.status
    })
    expect(status).toBe(200)
  } finally {
    await context.close()
  }
})

test('alerte de traduction : suit l’enregistrement sans recharger la page', async ({ page }) => {
  await signInAdmin(page)
  // A public image with its French alternative text only: the English one is missing.
  const png = await sharp({
    create: { width: 8, height: 8, channels: 3, background: '#ffffff' },
  })
    .png()
    .toBuffer()
  const created = await page.request.post('/api/media', {
    // Same-origin guard of the REST API (src/core/http): a browser sends its Origin.
    headers: { Origin: new URL(page.url()).origin },
    multipart: {
      file: { name: 'alerte-traduction.png', mimeType: 'image/png', buffer: png },
      _payload: JSON.stringify({ alt: 'Image de test' }),
    },
  })
  expect(created.ok(), await created.text()).toBe(true)
  const { doc } = (await created.json()) as { doc: { id: number } }
  await page.goto(`/admin/collections/media/${String(doc.id)}?locale=en`)
  await page.waitForLoadState('networkidle')
  const alert = page.getByRole('status').filter({ hasText: 'Traduction anglaise incomplète' })
  await expect(alert).toContainText('Texte alternatif')
  await expect(page.getByText('Rechargez la page')).toHaveCount(0)

  await page.locator('#field-alt').fill('Test image')
  await page.getByRole('button', { name: 'Sauvegarder', exact: true }).click()
  await expect(alert).toHaveCount(0)
})

test('mode sombre : changer de langue garde le thème, sans erreur de script', async ({ page }) => {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/fr')
  await page.evaluate(() => {
    localStorage.setItem('site-theme', 'dark')
  })
  await page.reload()
  expect(await isDark(page)).toBe(true)
  await page.getByRole('link', { name: /^EN/ }).click()
  await expect(page).toHaveURL(/\/en(\/|$)/)
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  // The new root layout resets <html> as soon as it commits (lang included); ThemeSync, rendered
  // with the page's body, puts the class back right after: waited for, never read once (a loaded
  // machine read it in between, lot/2026-12-07-1).
  await expect(page.locator('html')).toHaveClass(/(^|\s)dark(\s|$)/)
  expect(errors.filter((text) => /script tag/i.test(text))).toEqual([])
})

/**
 * Waits until the admin form is quiet, as a person who stopped typing leaves it: Payload sends the
 * form's state 250 ms after the last key, so after 300 ms without a key every such request has
 * left; then none is still waiting for its answer. Works whatever the request carries.
 */
function formStateWatch(page: Page) {
  const pending = new Set<unknown>()
  const isFormState = (request: {
    method(): string
    url(): string
    headers(): Record<string, string>
  }) =>
    request.method() === 'POST' &&
    new URL(request.url()).pathname.startsWith('/admin/') &&
    request.headers()['next-action'] !== undefined
  page.on('request', (request) => {
    if (isFormState(request)) pending.add(request)
  })
  page.on('requestfinished', (request) => pending.delete(request))
  page.on('requestfailed', (request) => pending.delete(request))
  // Twice: an answer may queue the next request (Payload chains its form-state tasks).
  return async function quiet() {
    for (let round = 0; round < 2; round++) {
      await page.waitForTimeout(300)
      await expect.poll(() => pending.size, { timeout: 15_000 }).toBe(0)
    }
  }
}

test('« Comptes de test » : la ligne fausse reste dite, même quand la réponse du formulaire revient après l’enregistrement refusé', async ({
  page,
}) => {
  // erreur-comptes-test-cote-client: Payload sends the form's state 250 ms after the last key,
  // without validating it; its answer, back after the refused save, marked the field valid again
  // and hid « Ligne N : … ». Saved here once that request has left, its answer held back as on the
  // CI runner: the line stays named, from the list as it is shown.
  await signInAdmin(page)
  const save = async (settings: Record<string, unknown>) =>
    page.evaluate(
      async (body) =>
        (
          await fetch('/api/globals/site-settings', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          })
        ).status,
      settings,
    )
  await page.goto('/admin/globals/site-settings')
  await page.waitForLoadState('networkidle')
  expect(await save({ maintenance: true, maintenanceTesters: '' })).toBe(200)
  try {
    await page.reload()
    await page.waitForLoadState('networkidle')
    await lateFormState(page)
    const quiet = formStateWatch(page)
    const field = page.getByLabel('Comptes de test')
    // Saved once the form's state has left, its answer held back: it comes after the refusal.
    const sent = page.waitForRequest(
      (request) =>
        request.method() === 'POST' &&
        new URL(request.url()).pathname.startsWith('/admin/') &&
        request.headers()['next-action'] !== undefined,
    )
    await field.fill('ana@exemple.test\npas-une-adresse')
    await sent
    await page.getByRole('button', { name: 'Sauvegarder' }).click()
    await expect(
      page.getByText('Le champ suivant n’est pas valide : Comptes de test'),
    ).toBeVisible()
    // Every late answer of the form back.
    await quiet()
    await expect(
      page.getByText('Ligne 2 : « pas-une-adresse » n’est pas une adresse email.').first(),
    ).toBeVisible()
    await expect(field).toHaveValue('ana@exemple.test\npas-une-adresse')
  } finally {
    expect(await save({ maintenance: false, maintenanceTesters: '' })).toBe(200)
  }
})

test('« Comptes de test » : on tape une adresse librement, vérifiée seulement à l’enregistrement', async ({
  page,
}) => {
  // On 3 December 2026 each pause while typing erased the field (a page refresh on every
  // form-state round trip): the address is typed a character at a time, slower than the form's
  // own round trips, as someone who looks for « . » and « @ » on the keyboard.
  await signInAdmin(page)
  const save = async (settings: Record<string, unknown>) =>
    page.evaluate(
      async (body) =>
        (
          await fetch('/api/globals/site-settings', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          })
        ).status,
      settings,
    )
  await page.goto('/admin/globals/site-settings')
  await page.waitForLoadState('networkidle')
  expect(await save({ maintenance: true, maintenanceTesters: '' })).toBe(200)
  try {
    await page.reload()
    await page.waitForLoadState('networkidle')
    const field = page.getByLabel('Comptes de test')
    await field.click()
    await page.keyboard.type('Nayan.Test@Exemple.test', { delay: 700 })
    await expect(field).toHaveValue('Nayan.Test@Exemple.test')
    // A wrong line is named on save, and nothing typed is lost. Saved as someone who stops typing
    // first: Payload sends the form's state 250 ms after the last key, without validating it, and
    // if that answer came back after a refused save it would mark the field valid again (its
    // merge: an unvalidated field counts as valid), hiding the line's message. Seen on the CI
    // runner (a site of the starter, 3 December 2026; the starter's PR #8, 4 December).
    // Its answers held back, as on the runner: without waiting for it, this test fails here.
    await lateFormState(page)
    const quiet = formStateWatch(page)
    await field.press('Enter')
    await page.keyboard.type('pas-une-adresse', { delay: 50 })
    await quiet()
    await page.getByRole('button', { name: 'Sauvegarder' }).click()
    await expect(
      page.getByText('Le champ suivant n’est pas valide : Comptes de test'),
    ).toBeVisible()
    await expect(
      page.getByText('Ligne 2 : « pas-une-adresse » n’est pas une adresse email.').first(),
    ).toBeAttached()
    await expect(field).toHaveValue('Nayan.Test@Exemple.test\npas-une-adresse')
    // Fixed, then saved tidy: lower case, one per line.
    await field.fill('Nayan.Test@Exemple.test\n\n')
    await quiet()
    // Reloaded once the save is answered, never before.
    const saved = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === '/api/globals/site-settings',
    )
    await page.getByRole('button', { name: 'Sauvegarder' }).click()
    expect((await saved).status()).toBe(200)
    await page.reload()
    await page.waitForLoadState('networkidle')
    await expect(page.getByLabel('Comptes de test')).toHaveValue('nayan.test@exemple.test')
  } finally {
    expect(await save({ maintenance: false, maintenanceTesters: '' })).toBe(200)
  }
})
