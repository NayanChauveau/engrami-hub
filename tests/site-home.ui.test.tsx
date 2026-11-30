import './support/dom'
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { cleanup, render, screen, within } from '@testing-library/react/pure'
import { HomePage } from '../src/site/HomePage'

afterEach(cleanup)

const ADDON = 'https://addon.test/engrami'

void test('home: three steps that end on « Suivre », and the add-on to install', () => {
  render(<HomePage locale="fr" recent={null} addonUrl={ADDON} />)
  const how = screen.getByRole('region', { name: 'Trois étapes, puis plus rien à faire' })
  assert.deepEqual(
    within(how)
      .getAllByRole('heading', { level: 3 })
      .map((heading) => heading.textContent),
    ['Trouvez un deck', 'Connectez Anki, une fois', 'Suivez, c’est tout'],
  )
  assert.ok(within(how).getByText(/Outils › Engrami › Se connecter/))
  assert.ok(within(how).getByText(/Cliquez sur Suivre dans Anki/))
  assert.equal(within(how).queryByText(/Collez son adresse/), null)
  assert.equal(
    within(how).getByRole('link', { name: 'Installer l’extension' }).getAttribute('href'),
    ADDON,
  )
})

void test('home: the same steps in English', () => {
  render(<HomePage locale="en" recent={null} addonUrl={ADDON} />)
  const how = screen.getByRole('region', { name: 'Three steps, then nothing left to do' })
  assert.deepEqual(
    within(how)
      .getAllByRole('heading', { level: 3 })
      .map((heading) => heading.textContent),
    ['Find a deck', 'Connect Anki, once', 'Follow, that’s all'],
  )
  assert.ok(within(how).getByRole('link', { name: 'Install the add-on' }))
})
