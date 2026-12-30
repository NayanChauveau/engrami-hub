import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createGithubRoutes } from '../src/modules/decks/adapters/http/github-routes'
import type { CallbackResult } from '../src/modules/decks/application/github-links'

// GET /api/decks/github/callback: where GitHub sends the author back. The use cases are tested in
// tests/decks.github-links.test.ts; here, only where each outcome sends the browser.

const linked = {
  deck: 42,
  installation: 99,
  repositoryId: 1,
  owner: 'ada',
  name: 'capitales',
  ownerId: 1000,
  defaultBranch: 'main',
  private: false,
  broken: null,
  suggestions: false,
  publishing: false,
  publishBranch: 'main',
  publishWorkflow: 'deck.yml',
  lastVerifiedPublishAt: null,
}

function setup(
  options: {
    result?: CallbackResult
    customer?: number | null
    off?: boolean
    blocked?: boolean
  } = {},
) {
  const calls: unknown[][] = []
  const routes = createGithubRoutes({
    links: async () =>
      options.off
        ? null
        : {
            callback: async (...args) => {
              calls.push(args)
              return options.result ?? { linked }
            },
          },
    customer: async () => (options.customer === undefined ? 7 : options.customer),
    deckId: async (deck) => (deck === 42 ? 'capitales' : null),
    blocked: async () => options.blocked ?? false,
  })
  const get = (query: string, language = 'fr') =>
    routes.callback(
      new Request(`https://hub.test/api/decks/github/callback${query}`, {
        headers: { 'accept-language': language },
      }),
    )
  return { get, calls }
}
const where = (response: Response) => response.headers.get('location')
const ok = '?code=abc&installation_id=99&state=tok'

void test('a link made: back to the deck page, nothing of the exchange kept in the address', async () => {
  const s = setup()
  const response = await s.get(ok)
  assert.equal(response.status, 303)
  assert.equal(where(response), '/fr/compte/decks/capitales?github=linked')
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer')
  assert.deepEqual(s.calls, [[7, { code: 'abc', installation: 99, state: 'tok' }]])
})

void test('back in the language of the page the author started from, not the browser’s', async () => {
  const s = setup()
  const response = await s.get('?code=abc&installation_id=99&state=fr.tok', 'en-US,en;q=0.9')
  assert.equal(where(response), '/fr/compte/decks/capitales?github=linked')
  // The use cases get the token alone.
  assert.deepEqual(s.calls, [[7, { code: 'abc', installation: 99, state: 'tok' }]])
  // A language the site does not have: the browser's, as for a state without one.
  assert.match(where(await s.get('?code=abc&state=xx.tok', 'en')) ?? '', /^\/en\//)
})

void test('several repositories: the state comes back with the pick flag, never the list', async () => {
  const s = setup({
    result: {
      pick: {
        deck: 42,
        repositories: [
          {
            id: 1,
            owner: 'ada',
            name: 'a',
            ownerId: 1000,
            defaultBranch: 'main',
            private: false,
            installation: 99,
          },
          {
            id: 2,
            owner: 'ada',
            name: 'b',
            ownerId: 1000,
            defaultBranch: 'main',
            private: false,
            installation: 99,
          },
        ],
      },
    },
  })
  const location = where(await s.get(ok, 'en-GB')) ?? ''
  assert.equal(location, '/en/compte/decks/capitales?github=pick&state=tok')
  assert.ok(!/ada|repositor/.test(location))
})

void test('a refusal goes back to the deck with its code; without a deck, to the author space', async () => {
  const withDeck = setup({ result: { error: 'no_admin_repository', deck: 42 } })
  assert.equal(
    where(await withDeck.get(ok)),
    '/fr/compte/decks/capitales?github=error-no_admin_repository',
  )
  const noDeck = setup({ result: { error: 'state', deck: null } })
  assert.equal(where(await noDeck.get(ok)), '/fr/compte/decks?github=error-state')
})

void test('no installation id is passed on as null; a malformed one too', async () => {
  const s = setup()
  await s.get('?code=abc&state=tok')
  await s.get('?code=abc&installation_id=-3&state=tok')
  await s.get('?code=abc&installation_id=12abc&state=tok')
  assert.deepEqual(
    s.calls.map((call) => (call[1] as { installation: number | null }).installation),
    [null, null, null],
  )
})

void test("GitHub's own error and a request without state or code never reach the use cases", async () => {
  const s = setup()
  assert.equal(
    where(await s.get('?error=access_denied&state=tok')),
    '/fr/compte/decks?github=error-denied',
  )
  assert.equal(where(await s.get('?installation_id=99')), '/fr/compte/decks?github=error-state')
  assert.equal(
    where(await s.get('?code=abc&installation_id=99')),
    '/fr/compte/decks?github=error-state',
  )
  assert.deepEqual(s.calls, [])
})

void test('signed out: sent to the author space (which asks to sign in), the state unused', async () => {
  const s = setup({ customer: null })
  assert.equal(where(await s.get(ok)), '/fr/compte/decks')
  assert.deepEqual(s.calls, [])
})

void test('maintenance keeps visitors out; the feature off is a 404', async () => {
  const blocked = setup({ blocked: true })
  assert.equal(where(await blocked.get(ok)), '/fr/compte/decks')
  assert.deepEqual(blocked.calls, [])
  const off = setup({ off: true })
  assert.equal((await off.get(ok)).status, 404)
  assert.deepEqual(off.calls, [])
})
