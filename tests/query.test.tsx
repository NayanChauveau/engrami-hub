// src/core/query: the islands' cache (TanStack Query), what the server read handed to it, and the
// optimistic write with its way back.
import './support/dom'
import './support/query-timers'
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { act, cleanup, render, screen } from '@testing-library/react/pure'
import { dehydrate, useQuery, useQueryClient } from '@tanstack/react-query'
import { QueryIsland } from '../src/core/query/QueryIsland'
import { STALE_MS, makeQueryClient } from '../src/core/query/query-client'
import { optimistic } from '../src/core/query/optimistic'

afterEach(cleanup)

void test('the cache: reads stay fresh 30 s and are tried twice; a write is never replayed', () => {
  const client = makeQueryClient()
  const { queries, mutations } = client.getDefaultOptions()
  assert.ok(queries)
  assert.ok(mutations)
  assert.equal(STALE_MS, 30_000)
  assert.equal(queries.staleTime, STALE_MS)
  assert.equal(queries.retry, 1)
  assert.equal(mutations.retry, false)
  assert.notEqual(makeQueryClient(), client, 'a new cache for each server render')
})

function Reader({ name }: { name: string }) {
  const { data } = useQuery({
    queryKey: ['test', name],
    queryFn: () => Promise.resolve(`asked: ${name}`),
  })
  return <p>{data ?? 'nothing yet'}</p>
}

void test('an island shows at once what the server read, and the browser keeps one cache', async () => {
  const server = makeQueryClient()
  server.setQueryData(['test', 'read'], 'read by the server')
  const caches = new Set<unknown>()
  function Cache() {
    caches.add(useQueryClient())
    return null
  }
  render(
    <>
      <QueryIsland state={dehydrate(server)}>
        <Reader name="read" />
        <Cache />
      </QueryIsland>
      <QueryIsland>
        <Cache />
      </QueryIsland>
    </>,
  )
  screen.getByText('read by the server')
  assert.equal(caches.size, 1, 'every island of the page shares the browser’s cache')
  // Without a state, an island reads for itself.
  render(
    <QueryIsland>
      <Reader name="alone" />
    </QueryIsland>,
  )
  await screen.findByText('asked: alone')
})

void test('optimistic: written at once, taken back when refused, read again either way', async () => {
  const client = makeQueryClient()
  const key = ['test', 'list']
  client.setQueryData<string[]>(key, ['a'])
  const steps = optimistic<string[], string>(client, key, (current, added) => [
    ...(current ?? []),
    added,
  ])
  const context = await steps.onMutate('b')
  assert.deepEqual(client.getQueryData(key), ['a', 'b'])
  assert.deepEqual(context.before, ['a'])
  steps.onError(new Error('refused'), 'b', context)
  assert.deepEqual(client.getQueryData(key), ['a'])
  await act(() => steps.onSettled())
  assert.equal(client.getQueryState(key)?.isInvalidated, true)
})

void test('optimistic: a read on its way is stopped, so its old answer cannot undo the change', async () => {
  const client = makeQueryClient()
  const key = ['test', 'slow']
  client.setQueryData<number>(key, 1)
  let answer!: (value: number) => void
  void client.query({
    queryKey: key,
    staleTime: 0,
    queryFn: () =>
      new Promise<number>((resolve) => {
        answer = resolve
      }),
  })
  const steps = optimistic<number, number>(client, key, (_current, value) => value)
  await steps.onMutate(2)
  answer(1)
  await act(() => Promise.resolve())
  assert.equal(client.getQueryData(key), 2)
})
