import './support/dom'
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { cleanup, fireEvent, render, screen } from '@testing-library/react/pure'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogTrigger,
} from '../src/site/ui/primitives/dialog'

afterEach(cleanup)

function Example({ dismissible = true }: { dismissible?: boolean }) {
  return (
    <Dialog dismissible={dismissible}>
      <DialogTrigger>Ouvrir</DialogTrigger>
      <DialogContent title="Nouveau deck" description="Donnez son identifiant." closeLabel="Fermer">
        <input aria-label="Identifiant" />
        <DialogFooter>
          <DialogClose>Annuler</DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

void test('dialog: opens on trigger, named by its title and described', () => {
  render(<Example />)
  assert.equal(screen.queryByRole('dialog'), null)
  fireEvent.click(screen.getByRole('button', { name: 'Ouvrir' }))
  const dialog = screen.getByRole('dialog', { name: 'Nouveau deck' })
  assert.ok(dialog.textContent.includes('Donnez son identifiant.'))
  fireEvent.click(screen.getByRole('button', { name: 'Fermer' }))
  assert.equal(screen.queryByRole('dialog'), null)
})

void test('dialog: Escape closes it and gives the focus back to the trigger', async () => {
  render(<Example />)
  const trigger = screen.getByRole('button', { name: 'Ouvrir' })
  fireEvent.click(trigger)
  fireEvent.keyDown(screen.getByRole('dialog', { name: 'Nouveau deck' }), { key: 'Escape' })
  assert.equal(screen.queryByRole('dialog'), null)
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.ok(document.activeElement === trigger, 'focus back on the trigger')
})

void test('dialog: a DialogClose button closes it and gives the focus back to the trigger', async () => {
  render(<Example />)
  const trigger = screen.getByRole('button', { name: 'Ouvrir' })
  fireEvent.click(trigger)
  fireEvent.click(screen.getByRole('button', { name: 'Annuler' }))
  assert.equal(screen.queryByRole('dialog'), null)
  // Base UI gives the focus back right after closing; compared as a boolean (printing two jsdom
  // nodes in a failure message never ends).
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.ok(document.activeElement === trigger, 'focus back on the trigger')
})

void test('dialog: a click beside it closes it', async () => {
  render(<Example />)
  fireEvent.click(screen.getByRole('button', { name: 'Ouvrir' }))
  assert.ok(screen.getByRole('dialog', { name: 'Nouveau deck' }))
  fireEvent.pointerDown(document.body)
  fireEvent.mouseDown(document.body)
  fireEvent.click(document.body)
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(screen.queryByRole('dialog'), null)
})

void test('dialog: not dismissible, neither Escape nor a click beside it closes it; its buttons do', async () => {
  render(<Example dismissible={false} />)
  const trigger = screen.getByRole('button', { name: 'Ouvrir' })
  fireEvent.click(trigger)
  const dialog = screen.getByRole('dialog', { name: 'Nouveau deck' })
  fireEvent.keyDown(dialog, { key: 'Escape' })
  fireEvent.pointerDown(document.body)
  fireEvent.mouseDown(document.body)
  fireEvent.click(document.body)
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.ok(screen.queryByRole('dialog', { name: 'Nouveau deck' }), 'still open')
  fireEvent.click(screen.getByRole('button', { name: 'Fermer' }))
  assert.equal(screen.queryByRole('dialog'), null)
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.ok(document.activeElement === trigger, 'focus back on the trigger')
})
