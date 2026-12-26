// src/core/forms: the focus of a React Hook Form form (the first wrong field in the order shown,
// or a field named by the server once the sending is over) and the server's refusals under their
// field, the typing kept.
import './support/dom'
import '../src/core/zod'
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react/pure'
import { zodResolver } from '@hookform/resolvers/zod'
import { useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { z } from 'zod'
import { firstInvalid, useFieldFocus } from '../src/core/forms/field-focus'
import { attachServerError, type ServerFieldErrors } from '../src/core/forms/server-errors'

/** The form around a button: always there in these tests. */
function formOf(button: HTMLElement): HTMLFormElement {
  const form = button.closest('form')
  assert.ok(form)
  return form
}

afterEach(cleanup)

const schema = z.object({
  country: z.string().min(1, 'Choose a country.'),
  name: z.string().trim().min(1, 'Enter a name.'),
  email: z.email({ error: 'Enter an email.' }),
})
type Values = z.input<typeof schema>
const ORDER = ['country', 'name', 'email'] as const
const refusals: ServerFieldErrors<Values> = {
  email_taken: { field: 'email', message: 'This email is already used.' },
}

/**
 * A form where the Controller field (country) is shown first but mounts after the register fields,
 * as a select often does; `answer` is the server's error code, or null for a success.
 */
function TestForm({ answer }: { answer: () => Promise<string | null> }) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const {
    register,
    control,
    handleSubmit,
    setError,
    setFocus,
    formState: { errors },
  } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { country: '', name: '', email: '' },
    mode: 'onTouched',
    reValidateMode: 'onChange',
    shouldFocusError: false,
  })
  const { onInvalid, focusWhenFree } = useFieldFocus<Values>({ order: ORDER, setFocus, busy })
  const send = async () => {
    setBusy(true)
    const code = await answer()
    if (code && !attachServerError(code, refusals, { setError, focus: focusWhenFree }))
      setMessage(`refused: ${code}`)
    setBusy(false)
  }
  return (
    <form noValidate onSubmit={(event) => void handleSubmit(send, onInvalid)(event)}>
      <div style={{ display: 'flex', flexDirection: 'column-reverse' }}>
        <input aria-label="Name" disabled={busy} {...register('name')} />
        <Controller
          name="country"
          control={control}
          render={({ field }) => (
            <select aria-label="Country" disabled={busy} {...field}>
              <option value="">Choose</option>
              <option value="FR">France</option>
            </select>
          )}
        />
      </div>
      <input aria-label="Email" disabled={busy} {...register('email')} />
      {errors.email?.message && <p>{errors.email.message}</p>}
      {message && <p role="alert">{message}</p>}
      <button type="submit">Send</button>
    </form>
  )
}

void test('firstInvalid: the order shown decides, nested names included', () => {
  const errors = { email: { type: 'x' }, name: { type: 'x' } }
  assert.equal(firstInvalid(['country', 'name', 'email'] as const, errors as never), 'name')
  assert.equal(
    firstInvalid(['address.city', 'email'] as never, { address: { city: { type: 'x' } } }),
    'address.city',
  )
  assert.equal(firstInvalid(['name'] as never, {}), undefined)
})

void test('a wrong form focuses its first field in the order shown, not in mount order', async () => {
  render(<TestForm answer={() => Promise.resolve(null)} />)
  fireEvent.submit(formOf(screen.getByRole('button', { name: 'Send' })))
  await act(() => Promise.resolve())
  await waitFor(() => {
    assert.equal(document.activeElement === screen.getByRole('combobox', { name: 'Country' }), true)
  })
  fireEvent.change(screen.getByRole('combobox', { name: 'Country' }), { target: { value: 'FR' } })
  fireEvent.submit(formOf(screen.getByRole('button', { name: 'Send' })))
  await act(() => Promise.resolve())
  await waitFor(() => {
    assert.equal(document.activeElement === screen.getByRole('textbox', { name: 'Name' }), true)
  })
})

void test('a refusal the server names goes under its field, focused once the sending is over', async () => {
  let refuse!: (code: string) => void
  render(
    <TestForm
      answer={() =>
        new Promise((resolve) => {
          refuse = resolve
        })
      }
    />,
  )
  fireEvent.change(screen.getByRole('combobox', { name: 'Country' }), { target: { value: 'FR' } })
  fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Camille' } })
  fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), {
    target: { value: 'camille@example.test' },
  })
  fireEvent.submit(formOf(screen.getByRole('button', { name: 'Send' })))
  await act(() => Promise.resolve())
  const email = screen.getByRole<HTMLInputElement>('textbox', { name: 'Email' })
  assert.equal(email.disabled, true)
  await act(async () => {
    refuse('email_taken')
    await Promise.resolve()
  })
  await screen.findByText('This email is already used.')
  await waitFor(() => {
    assert.equal(document.activeElement === email, true)
  })
  assert.equal(email.value, 'camille@example.test', 'nothing typed is cleared')
})

void test('a refusal of no field is left to the form’s own message', async () => {
  render(<TestForm answer={() => Promise.resolve('rate_limit')} />)
  fireEvent.change(screen.getByRole('combobox', { name: 'Country' }), { target: { value: 'FR' } })
  fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Camille' } })
  fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), {
    target: { value: 'camille@example.test' },
  })
  fireEvent.submit(formOf(screen.getByRole('button', { name: 'Send' })))
  assert.equal((await screen.findByRole('alert')).textContent, 'refused: rate_limit')
})

void test('attachServerError: an unknown or absent code is not a field’s', () => {
  const calls: unknown[] = []
  const form = {
    setError: (...args: unknown[]) => calls.push(args),
    focus: (name: unknown) => calls.push(name),
  }
  assert.equal(attachServerError(undefined, refusals, form as never), false)
  assert.equal(attachServerError('other', refusals, form as never), false)
  assert.equal(calls.length, 0)
  assert.equal(attachServerError('email_taken', refusals, form as never), true)
  assert.deepEqual(calls, [
    ['email', { type: 'server', message: 'This email is already used.' }],
    'email',
  ])
})
