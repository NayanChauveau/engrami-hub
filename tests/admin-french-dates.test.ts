import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fr } from 'date-fns/locale/fr'
import { getDefaultLocale } from 'react-datepicker'

// kit-dates-admin-francais: the first date field opened after signing in read « 15 Dec 2026 »,
// the next ones « 15 déc. 2026 »: Payload registered the picker's French only once its
// translations had loaded, after the first form was drawn. The administration's provider
// registers it as its module loads, before any form.
void test('kit-dates-admin-francais: the date picker is in French as soon as the administration loads', async () => {
  await import('../src/core/admin/components/FrenchDatePicker')
  assert.equal(getDefaultLocale(), 'fr')
  const registered: unknown = Reflect.get(globalThis, '__localeData__')
  assert.equal(
    typeof registered === 'object' && registered !== null ? Reflect.get(registered, 'fr') : null,
    fr,
  )
})

void test('kit-dates-admin-francais: the provider is in the administration, after its guard', async () => {
  const { ADMIN_GUARD_PROVIDER, FRENCH_DATES_PROVIDER } =
    await import('../src/core/admin/admin-guard')
  const { readFile } = await import('node:fs/promises')
  const config = await readFile(new URL('../src/core/payload/config.ts', import.meta.url), 'utf8')
  assert.match(config, /providers: \[ADMIN_GUARD_PROVIDER, FRENCH_DATES_PROVIDER\]/)
  assert.equal(FRENCH_DATES_PROVIDER, '/core/admin/components/FrenchDatePicker#FrenchDatePicker')
  assert.ok(ADMIN_GUARD_PROVIDER)
})
