import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  isAccountCreationExtension,
  sweepOpenings,
  refusedByModules,
  welcomeAccount,
  type AccountCreationExtension,
} from '../src/modules/accounts/application/account-creation'
import { accountHooks } from '../src/modules/accounts/adapters/better-auth/auth'

const account = { authUserId: 'u1', email: 'camille@exemple.fr' }

void test('without any extension, nothing runs at the opening of an account: the sign-in is as before', async () => {
  await welcomeAccount([], account)
  // Better Auth's hook: without a sender, it does nothing; with one, it hands over the new user.
  await accountHooks({}).user.create.after({ id: 'u1', email: account.email })
  const created: string[] = []
  await accountHooks({
    afterUserCreated: (user) => {
      created.push(`${user.id}:${user.email}`)
      return Promise.resolve()
    },
  }).user.create.after({ id: 'u1', email: account.email })
  assert.deepEqual(created, ['u1:camille@exemple.fr'])
})

void test('every module joins what it kept for the email, even past one that fails, then the run fails', async () => {
  const joined: string[] = []
  const join = (name: string): AccountCreationExtension => ({
    afterCreated: ({ authUserId, email }) => {
      joined.push(`${name}:${authUserId}:${email}`)
      return Promise.resolve()
    },
  })
  const failing: AccountCreationExtension = {
    afterCreated: () => Promise.reject(new Error('database unavailable')),
  }
  await assert.rejects(
    welcomeAccount([join('relations'), failing, join('sales'), {}], account),
    AggregateError,
  )
  assert.deepEqual(joined, ['relations:u1:camille@exemple.fr', 'sales:u1:camille@exemple.fr'])
})

void test('an `accounts` extension takes part in the opening only with its `creation` key', () => {
  assert.equal(isAccountCreationExtension({ creation: {} }), true)
  assert.equal(isAccountCreationExtension({ deletion: {} }), false)
  assert.equal(isAccountCreationExtension(null), false)
})

/** A module that joins at the opening and keeps rows for these addresses without an account. */
function waiting(name: string, emails: string[], joined: string[]): AccountCreationExtension {
  const sorted = [...emails].sort()
  return {
    afterCreated: ({ authUserId, email }) => {
      joined.push(`${name}:${authUserId}:${email}`)
      return Promise.resolve()
    },
    waitingEmails: ({ after, limit }) =>
      Promise.resolve(sorted.filter((one) => after === null || one > after).slice(0, limit)),
  }
}

/** The accounts these addresses have, among `accounts`; each read noted in `asked`. */
function accountsAmong(accounts: Map<string, string>, asked: string[][] = []) {
  return (emails: readonly string[]) => {
    asked.push([...emails])
    return Promise.resolve(new Map([...accounts].filter(([email]) => emails.includes(email))))
  }
}

void test('CPT-049: the sweep opens again every account whose address still has rows kept without one', async () => {
  const joined: string[] = []
  const asked: string[][] = []
  const accounts = new Map([
    ['ines@exemple.fr', 'u-ines'],
    ['paul@exemple.fr', 'u-paul'],
  ])
  const opened = await sweepOpenings(
    [
      // A row written by a sale while Inès's account opened (the race), and Paul's left behind.
      waiting('relations', ['ines@exemple.fr', 'paul@exemple.fr'], joined),
      waiting('sales', ['ines@exemple.fr', 'sans-compte@exemple.fr'], joined),
      {},
    ],
    accountsAmong(accounts, asked),
  )
  assert.equal(opened, 2)
  assert.deepEqual(asked, [
    ['ines@exemple.fr', 'paul@exemple.fr'],
    ['ines@exemple.fr', 'sans-compte@exemple.fr'],
  ])
  // The opening's own path, every module, once for each account, at the account's address.
  assert.deepEqual(joined.sort(), [
    'relations:u-ines:ines@exemple.fr',
    'relations:u-paul:paul@exemple.fr',
    'sales:u-ines:ines@exemple.fr',
    'sales:u-paul:paul@exemple.fr',
  ])
})

void test('CPT-049: the sweep reads the addresses page by page, never all at once', async () => {
  const asked: string[][] = []
  const emails = ['a@x.fr', 'b@x.fr', 'c@x.fr', 'd@x.fr', 'e@x.fr']
  const opened = await sweepOpenings(
    [waiting('relations', emails, [])],
    accountsAmong(new Map(emails.map((email) => [email, `u-${email}`])), asked),
    2,
  )
  assert.equal(opened, 5)
  assert.deepEqual(asked, [['a@x.fr', 'b@x.fr'], ['c@x.fr', 'd@x.fr'], ['e@x.fr']])
  // A module that would not follow `after` would loop for ever: the sweep stops it.
  await assert.rejects(
    sweepOpenings(
      [{ waitingEmails: () => Promise.resolve(['a@x.fr', 'b@x.fr']) }],
      accountsAmong(new Map()),
      2,
    ),
    /after/,
  )
})

void test('CPT-049: a module failing in the sweep stops neither the others nor the other accounts; the sweep fails at the end', async () => {
  const joined: string[] = []
  const failing: AccountCreationExtension = {
    afterCreated: () => Promise.reject(new Error('database unavailable')),
    waitingEmails: ({ after }) => Promise.resolve(after === null ? ['ines@exemple.fr'] : []),
  }
  await assert.rejects(
    sweepOpenings(
      [failing, waiting('sales', ['paul@exemple.fr'], joined)],
      accountsAmong(
        new Map([
          ['ines@exemple.fr', 'u-ines'],
          ['paul@exemple.fr', 'u-paul'],
        ]),
      ),
    ),
    AggregateError,
  )
  assert.deepEqual(joined.sort(), ['sales:u-ines:ines@exemple.fr', 'sales:u-paul:paul@exemple.fr'])
})

void test('CPT-049: with no address waiting, the sweep reads no account', async () => {
  let read = false
  const opened = await sweepOpenings([waiting('sales', [], []), {}], () => {
    read = true
    return Promise.resolve(new Map())
  })
  assert.equal(opened, 0)
  assert.equal(read, false)
})

void test('an address a module refuses opens no account: no code nor link, nor by Google or Apple', async () => {
  const closed = { refuses: (email: string) => Promise.resolve(email === 'clara@exemple.fr') }
  assert.equal(await refusedByModules([], 'clara@exemple.fr'), false)
  assert.equal(await refusedByModules([{}, closed], 'clara@exemple.fr'), true)
  assert.equal(await refusedByModules([{}, closed], 'lea@exemple.fr'), false)
  const hooks = accountHooks({ refusesNewAccount: closed.refuses })
  await assert.rejects(
    hooks.user.create.before({ email: 'Clara@Exemple.fr ' }),
    (error: unknown) =>
      Reflect.get(Object(Reflect.get(Object(error), 'body')), 'code') === 'ACCOUNT_REFUSED',
  )
  await hooks.user.create.before({ email: 'lea@exemple.fr' })
  // Without the sender, every address may open an account.
  await accountHooks({}).user.create.before({ email: 'clara@exemple.fr' })
})
