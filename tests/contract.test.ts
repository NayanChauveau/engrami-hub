import assert from 'node:assert/strict'
import { test } from 'node:test'
import '../src/core/zod'
import { z } from 'zod'
import {
  ContractError,
  callRoute,
  pathOf,
  queryKeyOf,
  queryOf,
  route,
} from '../packages/contract/src/index.ts'
import { answerRoute } from '../src/core/http/contract'

// One route described once, answered by the site and called by a client, without a network: the
// client's fetch hands its request to the site's handler.
const sales = route({
  method: 'GET',
  path: '/api/sales/:artist',
  input: z.object({ cursor: z.string().optional(), state: z.array(z.string()).optional() }),
  output: z.object({ sales: z.array(z.object({ id: z.string(), paidAt: z.iso.datetime() })) }),
})
const rename = route({
  method: 'POST',
  path: '/api/accounts/name',
  input: z.object({ name: z.string().min(1).max(80) }),
  output: z.object({ name: z.string() }),
})

const through =
  (
    handler: (
      request: Request,
      context: { params: Promise<Record<string, string>> },
    ) => Promise<Response>,
    params: Record<string, string> = {},
  ) =>
  (url: string, init: RequestInit) =>
    handler(new Request(url, init), { params: Promise.resolve(params) })

const options = (fetch: (url: string, init: RequestInit) => Promise<Response>) => ({
  baseURL: 'http://site.test',
  fetch,
  strict: true,
})

void test('a route checks its path, fills its parameters and refuses a missing one', () => {
  assert.throws(() => route({ ...rename, path: '/sales' }), /commence par \/api\//)
  assert.equal(pathOf(sales, { artist: 'a b' }), '/api/sales/a%20b')
  assert.throws(() => pathOf(sales), /paramètre artist absent/)
  assert.equal(queryOf({ z: 1, a: ['x', 'y'], none: undefined }), '?a=x&a=y&z=1')
  assert.equal(queryOf({}), '')
  assert.deepEqual(queryKeyOf(sales, { cursor: 'c' }, { artist: '7' }), [
    'GET',
    '/api/sales/:artist',
    { artist: '7' },
    { cursor: 'c' },
  ])
})

void test('a GET reads its query, a repeated key as an array, and its answer is typed and checked', async () => {
  let received: unknown
  const GET = answerRoute(sales, async ({ input, params }) => {
    received = { input, params }
    return { body: { sales: [{ id: 's1', paidAt: '2026-12-23T10:00:00.000Z' }] } }
  })
  const answer = await callRoute(
    sales,
    { cursor: 'c2', state: ['paid', 'refunded'] },
    { ...options(through(GET, { artist: '7' })), params: { artist: '7' } },
  )
  assert.deepEqual(answer, { sales: [{ id: 's1', paidAt: '2026-12-23T10:00:00.000Z' }] })
  assert.deepEqual(received, {
    input: { cursor: 'c2', state: ['paid', 'refunded'] },
    params: { artist: '7' },
  })
})

void test('a POST reads its JSON body; an input outside the contract is a 400 naming the field', async () => {
  const POST = answerRoute(rename, async ({ input }) => ({ body: { name: input.name.trim() } }))
  assert.deepEqual(await callRoute(rename, { name: ' Lise ' }, options(through(POST))), {
    name: 'Lise',
  })
  const refused = await POST(
    new Request('http://site.test/api/accounts/name', { method: 'POST', body: '{"name":""}' }),
  )
  assert.equal(refused.status, 400)
  const body = (await refused.json()) as { error: string; issues: { path: string }[] }
  assert.equal(body.error, 'invalid_input')
  assert.equal(body.issues[0]?.path, 'name')
  const broken = await POST(
    new Request('http://site.test/api/accounts/name', { method: 'POST', body: '{nope' }),
  )
  assert.equal(broken.status, 400)
  const large = await answerRoute(rename, async () => ({ body: { name: 'x' } }), { maxBody: 8 })(
    new Request('http://site.test/api/accounts/name', {
      method: 'POST',
      body: JSON.stringify({ name: 'a long name' }),
    }),
  )
  assert.equal(large.status, 413)
})

void test('outside production, the site refuses its own answer outside the contract (500)', async () => {
  const drifting = answerRoute(rename, async () => ({ body: { name: 42 } as never }))
  const response = await drifting(
    new Request('http://site.test/api/accounts/name', { method: 'POST', body: '{"name":"x"}' }),
  )
  assert.equal(response.status, 500)
  assert.deepEqual(await response.json(), { error: 'contract' })
  const unchecked = answerRoute(rename, async () => ({ body: { name: 42 } as never }), {
    checkOutput: false,
  })
  const sent = await unchecked(
    new Request('http://site.test/api/accounts/name', { method: 'POST', body: '{"name":"x"}' }),
  )
  assert.equal(sent.status, 200)
})

void test('a client: a body outside the contract throws when strict, is told and passed on otherwise', async () => {
  const old = async () => Response.json({ sales: [{ id: 's1' }] })
  await assert.rejects(
    callRoute(sales, {}, { ...options(old), params: { artist: '7' } }),
    (error: unknown) =>
      error instanceof ContractError && error.message.includes('hors contrat (sales.0.paidAt)'),
  )
  const told: ContractError[] = []
  const lenient = await callRoute(
    sales,
    {},
    {
      ...options(old),
      strict: false,
      onDrift: (error) => told.push(error),
      params: { artist: '7' },
    },
  )
  assert.deepEqual(lenient, { sales: [{ id: 's1' }] })
  assert.equal(told.length, 1)
})

void test('a client: any other status than 2xx throws with its status and its body', async () => {
  const refused = async () => Response.json({ error: 'forbidden' }, { status: 403 })
  await assert.rejects(
    callRoute(rename, { name: 'x' }, options(refused)),
    (error: unknown) =>
      error instanceof ContractError &&
      error.status === 403 &&
      (error.body as { error: string }).error === 'forbidden',
  )
  // The client checks its own input before anything leaves.
  await assert.rejects(callRoute(rename, { name: '' }, options(refused)), z.ZodError)
})
