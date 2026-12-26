import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { accessibilityViolations, guardEveryPage, pageOverflow } from './site-support'
import { siteAccountMessages as accountMessages } from '../../src/modules/accounts/site/messages'
import { deckMessages } from '../../src/modules/decks/messages'

guardEveryPage()
const field = (value: unknown, key: string): string => {
  const result: unknown = Reflect.get(Object(value), key)
  return typeof result === 'string' ? result : ''
}
for (const locale of ['fr', 'en'] as const)
  test(`Anki authorization, magic-link return, revoke and deny (${locale})`, async ({
    page,
    request,
    browser,
  }) => {
    const t = deckMessages[locale].devices
    const response = await request.post('/api/anki/device', {
      data: { device_name: 'Anki test (profil A)' },
      headers: { 'Accept-Language': locale },
    })
    expect(response.status()).toBe(200)
    const grant: unknown = await response.json()
    const code = field(grant, 'user_code')
    const deviceCode = field(grant, 'device_code')
    await page.goto(field(grant, 'verification_uri_complete'))
    await page.getByRole('main').getByRole('link', { name: t.signIn }).click()
    await page.waitForLoadState('networkidle')
    const email = `anki-${locale}-${Date.now()}@example.test`
    const signIn = accountMessages[locale].signIn
    await page.getByLabel(signIn.email).fill(email)
    await page.getByRole('button', { name: signIn.submit }).click()
    await expect(page.getByRole('main').getByRole('status')).toHaveText(signIn.sent)
    const file = process.env['ACCOUNTS_TEST_MAILBOX']
    if (!file) throw new Error('Mailbox missing')
    const mails = readFileSync(file, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as unknown)
    const link = field(mails.filter((mail) => field(mail, 'to') === email).at(-1), 'url')
    // The magic link can be opened in a different browser; its callback retains the device code.
    const other = await browser.newContext()
    try {
      const authorized = await other.newPage()
      await authorized.goto(link)
      await expect(authorized).toHaveURL(new RegExp(`/${locale}/anki/autoriser\\?code=${code}`))
      await authorized.waitForLoadState('networkidle')
      await expect(authorized.getByText(code, { exact: true })).toBeVisible()
      for (const colorScheme of ['light', 'dark'] as const) {
        await authorized.emulateMedia({ colorScheme })
        await authorized.reload()
        expect(await accessibilityViolations(authorized)).toEqual([])
        await authorized.setViewportSize({ width: 390, height: 844 })
        expect(await pageOverflow(authorized)).toBeLessThanOrEqual(0)
      }
      await authorized.getByRole('button', { name: t.approve, exact: true }).click()
      await expect(authorized.getByRole('main').getByRole('status')).toHaveText(t.approved)
      const issued = await request.post('/api/anki/token', { data: { device_code: deviceCode } })
      expect(issued.status()).toBe(200)
      const token = field(await issued.json(), 'access_token')
      expect(/^ena_[A-Za-z0-9_-]{43}$/.test(token)).toBeTruthy()
      const headers = { Authorization: `Bearer ${token}` }
      expect((await request.get('/api/anki/me', { headers })).status()).toBe(200)
      await authorized.goto(`/${locale}/compte/appareils`)
      await expect(authorized.getByText('Anki test (profil A)', { exact: true })).toBeVisible()
      for (const colorScheme of ['light', 'dark'] as const) {
        await authorized.emulateMedia({ colorScheme })
        await authorized.reload()
        expect(await accessibilityViolations(authorized)).toEqual([])
        expect(await pageOverflow(authorized)).toBeLessThanOrEqual(0)
      }
      await authorized.getByRole('button', { name: t.disconnect, exact: true }).click()
      await expect(authorized.getByText(t.empty)).toBeVisible()
      expect((await request.get('/api/anki/me', { headers })).status()).toBe(401)
      const refused = await request.post('/api/anki/device', {
        data: { device_name: 'Refused Anki' },
        headers: { 'Accept-Language': locale },
      })
      const denied: unknown = await refused.json()
      await authorized.goto(field(denied, 'verification_uri_complete'))
      await authorized.waitForLoadState('networkidle')
      await authorized.getByRole('button', { name: t.deny, exact: true }).click()
      await expect(authorized.getByRole('main').getByRole('status')).toHaveText(t.denied)
      const polled = await request.post('/api/anki/token', {
        data: { device_code: field(denied, 'device_code') },
      })
      expect(field(await polled.json(), 'error')).toBe('access_denied')
    } finally {
      await other.close()
    }
  })

// The code form is a plain GET form: without JavaScript the page refuses a wrong code itself;
// with it, the same schema refuses it before leaving the page. Either way, under the field.
for (const javaScriptEnabled of [false, true])
  test(`Anki authorization code form refuses a malformed code (JavaScript ${javaScriptEnabled ? 'on' : 'off'})`, async ({
    browser,
  }) => {
    const t = deckMessages.fr.devices
    const context = await browser.newContext({ javaScriptEnabled, locale: 'fr-FR' })
    try {
      const page = await context.newPage()
      await page.goto('/fr/anki/autoriser')
      const code = page.getByRole('textbox', { name: t.codeLabel })
      await code.fill('ABC')
      await page.getByRole('button', { name: t.continue }).click()
      await expect(page.getByRole('main').getByText(t.codeInvalid)).toBeVisible()
      await expect(code).toHaveAttribute('aria-invalid', 'true')
      await expect(code).toHaveValue('ABC')
      if (javaScriptEnabled) await expect(code).toBeFocused()
      await expect(page).toHaveURL(
        javaScriptEnabled ? /\/fr\/anki\/autoriser$/ : /\/fr\/anki\/autoriser\?code=ABC$/,
      )
      // The audit runs in the page: only with JavaScript.
      if (javaScriptEnabled) expect(await accessibilityViolations(page)).toEqual([])
      // A well-formed code goes on to the sign-in step, normalised.
      await code.fill('kqrd t422')
      await page.getByRole('button', { name: t.continue }).click()
      await expect(page.getByRole('main').getByRole('link', { name: t.signIn })).toBeVisible()
    } finally {
      await context.close()
    }
  })
