import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { buttonVariants } from '../../src/site/ui/primitives/button'
import { guardEveryPage } from './support'

// The site's Button keeps the contrast of its text under the pointer and under the keyboard's focus,
// in both themes (a site's checks failed on a hovered default Button, and moved the mouse away
// before axe: 27 December 2026). Each variant is drawn on a page of the site with its own classes.

const VARIANTS = ['default', 'outline', 'secondary', 'ghost', 'destructive', 'link'] as const

async function drawButtons(page: Page) {
  const buttons = VARIANTS.map((variant) => ({ variant, className: buttonVariants({ variant }) }))
  await page.evaluate((list) => {
    const box = document.createElement('div')
    box.id = 'etats-du-bouton'
    box.style.cssText = 'display:flex;gap:16px;padding:16px'
    for (const { variant, className } of list) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = className
      button.dataset['variant'] = variant
      button.textContent = `Bouton ${variant}`
      box.append(button)
    }
    document.querySelector('main')?.prepend(box)
  }, buttons)
}

/** Once its transition is over: two reads of its colours a frame apart agree. */
async function settled(button: Locator) {
  const colours = () =>
    button.evaluate((element) => {
      const style = getComputedStyle(element)
      return `${style.backgroundColor} ${style.color} ${style.boxShadow}`
    })
  await expect
    .poll(async () => {
      const before = await colours()
      await button.page().waitForTimeout(50)
      return before === (await colours())
    })
    .toBe(true)
}

async function contrastOf(page: Page, variant: string) {
  const { violations } = await new AxeBuilder({ page })
    .include(`#etats-du-bouton [data-variant="${variant}"]`)
    .withRules(['color-contrast'])
    .analyze()
  return violations.flatMap((violation) => violation.nodes.map((node) => node.failureSummary ?? ''))
}

guardEveryPage()

for (const scheme of ['light', 'dark'] as const) {
  test(`le bouton garde le contraste de son texte au survol et au focus, thème ${scheme === 'light' ? 'clair' : 'sombre'}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await page.goto('/fr')
    await page.waitForLoadState('networkidle')
    await expect(page.locator('html')).toHaveClass(
      scheme === 'dark' ? /(^|\s)dark(\s|$)/ : /^(?!.*\bdark\b)/,
    )
    await drawButtons(page)
    const found: string[] = []
    for (const variant of VARIANTS) {
      const button = page.locator(`#etats-du-bouton [data-variant="${variant}"]`)
      await button.hover()
      await settled(button)
      for (const failure of await contrastOf(page, variant))
        found.push(`survol ${variant} : ${failure}`)
      await page.mouse.move(0, 0)
      // The keyboard's focus (focus-visible), not a click's.
      await page.keyboard.press('Shift')
      await button.focus()
      await settled(button)
      for (const failure of await contrastOf(page, variant))
        found.push(`focus ${variant} : ${failure}`)
      await button.blur()
    }
    expect(found).toEqual([])
  })
}
