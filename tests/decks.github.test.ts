import assert from 'node:assert/strict'
import { createPublicKey, createVerify, generateKeyPairSync } from 'node:crypto'
import { test } from 'node:test'
import { githubConfig, type GitHubConfig } from '../src/modules/decks/application/github'
import {
  githubPrivateKey,
  UNREADABLE_PRIVATE_KEY,
} from '../src/modules/decks/adapters/github/private-key'
import { githubApp } from '../src/modules/decks/adapters/github/app'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fakeGitHub, fakeGitHubFile, fileGitHub } from '../src/modules/decks/adapters/github/fake'
import { githubClient } from '../src/modules/decks/composition'

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
})
// The deploy refuses a secret with a line break: the key is set as the .pem in base64, one line.
const pem = privateKey.trim()
const base64Key = Buffer.from(privateKey).toString('base64')

const config: GitHubConfig = {
  appId: '12345',
  clientId: 'Iv1.client',
  clientSecret: 'shh-client-secret',
  privateKey,
  slug: 'engrami',
}
const link = { installation: 99, repositoryId: 7, owner: 'ada', name: 'demo-deck' }
const issue = { title: 'Capitales: typo', body: 'Body', label: 'engrami' }

interface Call {
  url: string
  method: string
  headers: Record<string, string | undefined>
  body: unknown
}
type Reply = { status?: number; json?: unknown } | Error

const first = (calls: Call[]): Call => at(calls, 0)
const at = (calls: Call[], index: number): Call => {
  const call = calls[index]
  assert.ok(call, `no request #${index}`)
  return call
}

const stub = (replies: Reply[]) => {
  const calls: Call[] = []
  const fetchImpl = (async (input: string, init?: RequestInit) => {
    calls.push({
      url: input,
      method: init?.method ?? 'GET',
      headers: { ...(init?.headers as Record<string, string>) },
      body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
    })
    assert.ok(init?.signal, 'every request carries an abort signal')
    const reply = replies.shift()
    assert.ok(reply, `unexpected request ${input}`)
    if (reply instanceof Error) throw reply
    return new Response(JSON.stringify(reply.json ?? {}), { status: reply.status ?? 200 })
  }) as unknown as typeof fetch
  return { calls, fetchImpl }
}

void test('githubConfig is null unless the four secrets are set; values are trimmed', () => {
  assert.equal(githubConfig({}, 'engrami'), null)
  const env = {
    DECKS_GITHUB_APP_ID: '1',
    DECKS_GITHUB_APP_CLIENT_ID: 'c',
    DECKS_GITHUB_APP_CLIENT_SECRET: 's',
    DECKS_GITHUB_APP_PRIVATE_KEY: base64Key,
  }
  const expected = {
    appId: '1',
    clientId: 'c',
    clientSecret: 's',
    privateKey: base64Key,
    slug: 'engrami',
  }
  assert.deepEqual(githubConfig(env, 'engrami'), expected)
  assert.equal(githubConfig({ ...env, DECKS_GITHUB_APP_ID: '' }, 'engrami'), null)
  assert.deepEqual(
    githubConfig(
      {
        DECKS_GITHUB_APP_ID: '1\n',
        DECKS_GITHUB_APP_CLIENT_ID: ' c\n',
        DECKS_GITHUB_APP_CLIENT_SECRET: 's\r\n',
        DECKS_GITHUB_APP_PRIVATE_KEY: `\n${base64Key}\n`,
      },
      'engrami',
    ),
    expected,
  )
  assert.equal(githubConfig({ ...env, DECKS_GITHUB_APP_PRIVATE_KEY: undefined }, 'engrami'), null)
})

void test('the private key: the .pem in base64 on one line', () => {
  assert.equal(githubPrivateKey(base64Key), pem)
  // As `base64 -i key.pem | tr -d '\n'` gives it, or with the newline a store may keep.
  assert.equal(githubPrivateKey(`${base64Key}\n`), pem)
})

void test('the private key: a PEM on one line with escaped \\n', () => {
  assert.equal(githubPrivateKey(pem.replaceAll('\n', '\\n')), pem)
})

void test('the private key: the PEM as generated (a local .env)', () => {
  assert.equal(githubPrivateKey(privateKey), pem)
})

void test('an unreadable private key is refused by name, never shown', () => {
  const unreadable = [
    'not a key',
    Buffer.from('hello').toString('base64'),
    base64Key.slice(0, 200),
    '-----BEGIN PRIVATE KEY-----\\nAAAA\\n-----END PRIVATE KEY-----',
  ]
  for (const value of unreadable) {
    assert.throws(
      () => githubPrivateKey(value),
      (error: Error) => error.message === UNREADABLE_PRIVATE_KEY && !error.message.includes(value),
    )
  }
  assert.match(UNREADABLE_PRIVATE_KEY, /^DECKS_GITHUB_APP_PRIVATE_KEY illisible/)
})

void test('an unreadable private key turns the feature off instead of failing the page', () => {
  const env = {
    DECKS_GITHUB_APP_ID: '1',
    DECKS_GITHUB_APP_CLIENT_ID: 'c',
    DECKS_GITHUB_APP_CLIENT_SECRET: 's',
    DECKS_GITHUB_APP_PRIVATE_KEY: 'not a key',
  }
  assert.equal(githubClient(env), null)
  assert.notEqual(githubClient({ ...env, DECKS_GITHUB_APP_PRIVATE_KEY: base64Key }), null)
})

void test('install and OAuth urls', () => {
  const { fetchImpl } = stub([])
  const app = githubApp(config, fetchImpl)
  assert.equal(
    app.installUrl('a b&c'),
    'https://github.com/apps/engrami/installations/new?state=a%20b%26c',
  )
  assert.equal(
    app.oauthUrl('st/1'),
    'https://github.com/login/oauth/authorize?client_id=Iv1.client&state=st%2F1',
  )
})

void test('createIssue: RS256 JWT, scoped token, issue with label, renamed repository', async () => {
  const { calls, fetchImpl } = stub([
    { status: 201, json: { token: 'inst-token' } },
    {
      status: 201,
      json: {
        number: 12,
        html_url: 'https://github.com/ada/renamed/issues/12',
      },
    },
  ])
  const before = Math.floor(Date.now() / 1000)
  const result = await githubApp(config, fetchImpl).createIssue(link, issue)
  assert.deepEqual(result, {
    ok: true,
    number: 12,
    url: 'https://github.com/ada/renamed/issues/12',
    owner: 'ada',
    name: 'renamed',
  })
  const [tokenCall, issueCall] = calls as [Call, Call]
  assert.equal(tokenCall.url, 'https://api.github.com/app/installations/99/access_tokens')
  assert.equal(tokenCall.method, 'POST')
  assert.deepEqual(tokenCall.body, { repository_ids: [7], permissions: { issues: 'write' } })
  assert.equal(tokenCall.headers['Accept'], 'application/vnd.github+json')
  assert.equal(tokenCall.headers['X-GitHub-Api-Version'], '2022-11-28')
  const jwt = /^Bearer (.+)$/.exec(tokenCall.headers['Authorization'] ?? '')?.[1]
  assert.ok(jwt)
  const [h = '', p = '', s = ''] = jwt.split('.')
  assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url').toString()), { alg: 'RS256', typ: 'JWT' })
  const claims = JSON.parse(Buffer.from(p, 'base64url').toString()) as {
    iss: string
    iat: number
    exp: number
  }
  assert.equal(claims.iss, '12345')
  assert.ok(claims.iat <= before - 55 && claims.iat >= before - 65, 'iat is 60 s in the past')
  assert.ok(claims.exp - Math.floor(Date.now() / 1000) <= 600, 'exp within 10 minutes')
  assert.ok(claims.exp > claims.iat)
  assert.ok(
    createVerify('RSA-SHA256')
      .update(`${h}.${p}`)
      .verify(createPublicKey(publicKey), Buffer.from(s, 'base64url')),
    'signature verifies',
  )
  assert.equal(issueCall.url, 'https://api.github.com/repos/ada/demo-deck/issues')
  assert.equal(issueCall.method, 'POST')
  assert.equal(issueCall.headers['Authorization'], 'Bearer inst-token')
  assert.deepEqual(issueCall.body, { title: 'Capitales: typo', body: 'Body', labels: ['engrami'] })
})

void test('createIssue: a 422 that is not about the label fails without a second POST', async () => {
  const { calls, fetchImpl } = stub([
    { json: { token: 't' } },
    { status: 422, json: { message: 'Validation Failed', errors: [{ field: 'title' }] } },
  ])
  const result = await githubApp(config, fetchImpl).createIssue(link, issue)
  assert.deepEqual(result, { ok: false, error: 'unavailable' })
  assert.equal(calls.length, 2)
})

void test('createIssue: a label failure retries without the label and still succeeds', async () => {
  const { calls, fetchImpl } = stub([
    { json: { token: 't' } },
    {
      status: 422,
      json: { message: 'Validation Failed', errors: [{ field: 'labels', code: 'invalid' }] },
    },
    { status: 201, json: { number: 3, html_url: 'https://github.com/ada/demo-deck/issues/3' } },
  ])
  const result = await githubApp(config, fetchImpl).createIssue(link, issue)
  assert.deepEqual(result, {
    ok: true,
    number: 3,
    url: 'https://github.com/ada/demo-deck/issues/3',
    owner: 'ada',
    name: 'demo-deck',
  })
  assert.deepEqual(at(calls, 2).body, { title: 'Capitales: typo', body: 'Body' })
})

void test('createIssue: failures map to gone / issues_disabled / unavailable', async () => {
  const run = async (replies: Reply[]) => {
    const { fetchImpl } = stub(replies)
    return githubApp(config, fetchImpl).createIssue(link, issue)
  }
  assert.deepEqual(await run([{ status: 404 }]), { ok: false, error: 'gone' })
  assert.deepEqual(await run([{ status: 422 }]), { ok: false, error: 'gone' })
  assert.deepEqual(await run([{ json: { token: 't' } }, { status: 404 }]), {
    ok: false,
    error: 'gone',
  })
  assert.deepEqual(await run([{ json: { token: 't' } }, { status: 410 }]), {
    ok: false,
    error: 'issues_disabled',
  })
  for (const status of [401, 403, 500, 502]) {
    assert.deepEqual(
      await run([{ status }]),
      { ok: false, error: 'unavailable' },
      `token ${status}`,
    )
    assert.deepEqual(await run([{ json: { token: 't' } }, { status }]), {
      ok: false,
      error: 'unavailable',
    })
  }
  assert.deepEqual(await run([new Error('network down')]), { ok: false, error: 'unavailable' })
})

void test('createIssue: any 2xx is a success, even with an unreadable body', async () => {
  const run = async (reply: Reply) => {
    const { fetchImpl } = stub([{ json: { token: 't' } }, reply])
    return githubApp(config, fetchImpl).createIssue(link, issue)
  }
  assert.deepEqual(await run({ status: 201, json: {} }), {
    ok: true,
    number: 0,
    url: 'https://github.com/ada/demo-deck/issues',
    owner: 'ada',
    name: 'demo-deck',
  })
  assert.deepEqual(await run({ status: 201, json: { number: 4, html_url: 'weird' } }), {
    ok: true,
    number: 4,
    url: 'weird',
    owner: 'ada',
    name: 'demo-deck',
  })
})

void test('createIssue: a request over the timeout is unavailable', async () => {
  const fetchImpl = ((_url: string, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(new DOMException('timed out', 'TimeoutError'))
      })
    })) as unknown as typeof fetch
  const realTimeout = AbortSignal.timeout.bind(AbortSignal)
  let asked = 0
  AbortSignal.timeout = (ms: number) => {
    asked = ms
    return realTimeout(20)
  }
  try {
    const result = await githubApp(config, fetchImpl).createIssue(link, issue)
    assert.deepEqual(result, { ok: false, error: 'unavailable' })
    assert.equal(asked, 10_000)
  } finally {
    AbortSignal.timeout = realTimeout
  }
})

const repo = (id: number, admin: boolean) => ({
  id,
  name: `deck-${id}`,
  owner: { login: 'ada', id: 1000 },
  default_branch: 'main',
  private: false,
  permissions: { admin },
})

void test('userRepositories: exchange, installation check, listing with admin flag', async () => {
  const { calls, fetchImpl } = stub([
    { json: { access_token: 'user-token' } },
    { json: { total_count: 2, installations: [{ id: 5 }, { id: 99 }] } },
    { json: { total_count: 2, repositories: [repo(1, true), repo(2, false)] } },
  ])
  const result = await githubApp(config, fetchImpl).userRepositories('the-code', 99)
  assert.deepEqual(result, {
    ok: true,
    repositories: [
      {
        id: 1,
        owner: 'ada',
        name: 'deck-1',
        ownerId: 1000,
        defaultBranch: 'main',
        private: false,
        admin: true,
        installation: 99,
      },
      {
        id: 2,
        owner: 'ada',
        name: 'deck-2',
        ownerId: 1000,
        defaultBranch: 'main',
        private: false,
        admin: false,
        installation: 99,
      },
    ],
  })
  assert.equal(first(calls).url, 'https://github.com/login/oauth/access_token')
  assert.equal(first(calls).method, 'POST')
  assert.equal(first(calls).headers['Accept'], 'application/json')
  assert.deepEqual(first(calls).body, {
    client_id: 'Iv1.client',
    client_secret: 'shh-client-secret',
    code: 'the-code',
  })
  assert.match(at(calls, 1).url, /^https:\/\/api\.github\.com\/user\/installations\?per_page=100/)
  assert.equal(at(calls, 1).headers['Authorization'], 'Bearer user-token')
  assert.match(
    at(calls, 2).url,
    /^https:\/\/api\.github\.com\/user\/installations\/99\/repositories\?per_page=100&page=1$/,
  )
})

void test('userRepositories: denied cases and unavailable', async () => {
  const run = async (replies: Reply[]) => {
    const { fetchImpl } = stub(replies)
    return githubApp(config, fetchImpl).userRepositories('c', 99)
  }
  assert.deepEqual(await run([{ json: { error: 'bad_verification_code' } }]), {
    ok: false,
    error: 'denied',
  })
  assert.deepEqual(
    await run([{ json: { access_token: 't' } }, { json: { installations: [{ id: 5 }] } }]),
    { ok: false, error: 'denied' },
  )
  assert.deepEqual(await run([{ status: 500 }]), { ok: false, error: 'unavailable' })
  assert.deepEqual(await run([{ json: { access_token: 't' } }, { status: 503 }]), {
    ok: false,
    error: 'unavailable',
  })
  assert.deepEqual(await run([new Error('down')]), { ok: false, error: 'unavailable' })
})

void test('userRepositories: pages of 100, stopping on a short page, at most 10 pages', async () => {
  const page = (from: number, count: number) => ({
    json: { repositories: Array.from({ length: count }, (_, i) => repo(from + i, true)) },
  })
  const two = stub([
    { json: { access_token: 't' } },
    { json: { installations: [{ id: 99 }] } },
    page(0, 100),
    page(100, 3),
  ])
  const result = await githubApp(config, two.fetchImpl).userRepositories('c', 99)
  assert.ok(result.ok && result.repositories.length === 103)
  assert.match(at(two.calls, 3).url, /page=2$/)

  const full = stub([
    { json: { access_token: 't' } },
    { json: { installations: [{ id: 99 }] } },
    ...Array.from({ length: 10 }, (_, i) => page(i * 100, 100)),
  ])
  const capped = await githubApp(config, full.fetchImpl).userRepositories('c', 99)
  assert.ok(capped.ok && capped.repositories.length === 1000)
  assert.equal(full.calls.length, 12, 'no eleventh page is requested')
})

void test('userRepositories without an installation: every installation of the user, each repository tagged', async () => {
  const { calls, fetchImpl } = stub([
    { json: { access_token: 't' } },
    { json: { installations: [{ id: 5 }, { id: 99 }] } },
    { json: { repositories: [repo(1, true)] } },
    { json: { repositories: [repo(2, true), repo(3, false)] } },
  ])
  const result = await githubApp(config, fetchImpl).userRepositories('c', null)
  assert.deepEqual(result, {
    ok: true,
    repositories: [
      {
        id: 1,
        owner: 'ada',
        name: 'deck-1',
        ownerId: 1000,
        defaultBranch: 'main',
        private: false,
        admin: true,
        installation: 5,
      },
      {
        id: 2,
        owner: 'ada',
        name: 'deck-2',
        ownerId: 1000,
        defaultBranch: 'main',
        private: false,
        admin: true,
        installation: 99,
      },
      {
        id: 3,
        owner: 'ada',
        name: 'deck-3',
        ownerId: 1000,
        defaultBranch: 'main',
        private: false,
        admin: false,
        installation: 99,
      },
    ],
  })
  assert.match(at(calls, 2).url, /\/user\/installations\/5\/repositories\?per_page=100&page=1$/)
  assert.match(at(calls, 3).url, /\/user\/installations\/99\/repositories/)
})

void test('userRepositories: the installations are paged too (at most 10 pages)', async () => {
  const many = (from: number) => ({
    json: { installations: Array.from({ length: 100 }, (_, i) => ({ id: from + i })) },
  })
  const { calls, fetchImpl } = stub([
    { json: { access_token: 't' } },
    many(0),
    { json: { installations: [{ id: 100 }] } },
    { json: { repositories: [repo(1, true)] } },
  ])
  const result = await githubApp(config, fetchImpl).userRepositories('c', 100)
  assert.ok(result.ok && result.repositories[0]?.installation === 100)
  assert.match(at(calls, 2).url, /\/user\/installations\?per_page=100&page=2$/)
})

void test('the fake keeps issues and answers with settable outcomes', async () => {
  const fake = fakeGitHub()
  const ok = await fake.createIssue(link, issue)
  assert.ok(ok.ok && ok.number === 1 && ok.owner === 'ada')
  assert.equal(fake.issues.length, 1)
  assert.deepEqual(fake.issues[0]?.issue, issue)
  fake.set({ createIssue: { ok: false, error: 'gone' } })
  assert.deepEqual(await fake.createIssue(link, issue), { ok: false, error: 'gone' })
  assert.equal(fake.issues.length, 1)
  fake.set({
    repositories: {
      ok: true,
      repositories: [
        {
          id: 1,
          owner: 'ada',
          name: 'x',
          ownerId: 1000,
          defaultBranch: 'main',
          private: false,
          admin: true,
          installation: 1,
        },
      ],
    },
  })
  assert.deepEqual(await fake.userRepositories('c', 1), {
    ok: true,
    repositories: [
      {
        id: 1,
        owner: 'ada',
        name: 'x',
        ownerId: 1000,
        defaultBranch: 'main',
        private: false,
        admin: true,
        installation: 1,
      },
    ],
  })
  assert.deepEqual(await fake.userRepositories('c', null), {
    ok: true,
    repositories: [
      {
        id: 1,
        owner: 'ada',
        name: 'x',
        ownerId: 1000,
        defaultBranch: 'main',
        private: false,
        admin: true,
        installation: 1,
      },
    ],
  })
  assert.deepEqual(await fake.userRepositories('c', 2), { ok: false, error: 'denied' })
  fake.set({ repositories: { ok: false, error: 'denied' } })
  assert.deepEqual(await fake.userRepositories('c', 1), { ok: false, error: 'denied' })
  assert.match(fake.installUrl('s'), /state=s$/)
  assert.match(fake.oauthUrl('s'), /state=s$/)
})

void test('the fake GitHub of the browser journeys: outside production, or on the suite’s local production build only, only with its file, never beside the secrets', () => {
  const file = '/tmp/fake-github.json'
  assert.equal(fakeGitHubFile({ ENGRAMI_FAKE_GITHUB_FILE: file, NODE_ENV: 'development' }), file)
  assert.equal(fakeGitHubFile({ ENGRAMI_FAKE_GITHUB_FILE: file, NODE_ENV: 'test' }), file)
  const production = { ENGRAMI_FAKE_GITHUB_FILE: file, NODE_ENV: 'production' }
  // Production refuses it without its own switch, even beside the suite's other ones.
  assert.equal(
    fakeGitHubFile({
      ...production,
      ACCOUNTS_TEST_MAILBOX_LOCAL_PRODUCTION: 'true',
      APP_URL: 'http://127.0.0.1:3000',
    }),
    null,
  )
  // The suite's production build on this machine (série 62): its switch, for a loopback APP_URL.
  const local = { ...production, ENGRAMI_FAKE_GITHUB_LOCAL_PRODUCTION: 'true' }
  assert.equal(fakeGitHubFile({ ...local, APP_URL: 'http://127.0.0.1:3000' }), file)
  assert.equal(fakeGitHubFile({ ...local, APP_URL: 'http://localhost:3000/' }), file)
  assert.equal(fakeGitHubFile({ ...local, APP_URL: 'http://[::1]:3000' }), file)
  // Never for a public site, nor without APP_URL, nor with another value of the switch.
  assert.equal(fakeGitHubFile({ ...local, APP_URL: 'https://example.com' }), null)
  assert.equal(fakeGitHubFile({ ...local, APP_URL: 'https://localhost.example.com' }), null)
  assert.equal(fakeGitHubFile({ ...local, APP_URL: 'not a url' }), null)
  assert.equal(fakeGitHubFile(local), null)
  assert.equal(
    fakeGitHubFile({
      ...production,
      ENGRAMI_FAKE_GITHUB_LOCAL_PRODUCTION: '1',
      APP_URL: 'http://127.0.0.1:3000',
    }),
    null,
  )
  assert.equal(fakeGitHubFile({ NODE_ENV: 'development' }), null)
  assert.equal(fakeGitHubFile({ ENGRAMI_FAKE_GITHUB_FILE: '  ', NODE_ENV: 'development' }), null)
  // Without the file and the secrets, the feature is off; with the file, the fake is on.
  assert.equal(githubClient({ NODE_ENV: 'development' }), null)
  assert.equal(githubClient({ NODE_ENV: 'production', ENGRAMI_FAKE_GITHUB_FILE: file }), null)
  assert.notEqual(githubClient({ NODE_ENV: 'development', ENGRAMI_FAKE_GITHUB_FILE: file }), null)
  // With the four secrets, the real App wins over the fake.
  const secrets = {
    DECKS_GITHUB_APP_ID: '1',
    DECKS_GITHUB_APP_CLIENT_ID: 'c',
    DECKS_GITHUB_APP_CLIENT_SECRET: 's',
    DECKS_GITHUB_APP_PRIVATE_KEY: privateKey,
    NODE_ENV: 'development',
    ENGRAMI_FAKE_GITHUB_FILE: file,
  }
  assert.match(githubClient(secrets)?.installUrl('s1') ?? '', /^https:\/\/github\.com\//)
})

void test('the file-backed fake: addresses back to the callback, issues written to the file', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'fake-github-'))
  try {
    const file = join(directory, 'issues.json')
    const github = fileGitHub(file, 'http://127.0.0.1:3999/')
    assert.equal(
      github.installUrl('st/1'),
      'http://127.0.0.1:3999/api/decks/github/callback?code=fake-code&state=st%2F1&installation_id=1',
    )
    assert.equal(
      github.oauthUrl('st'),
      'http://127.0.0.1:3999/api/decks/github/callback?code=fake-code&state=st',
    )
    const listed = await github.userRepositories('fake-code', 1)
    assert.ok(listed.ok && listed.repositories.length === 1)
    assert.deepEqual(await github.userRepositories('fake-code', 2), { ok: false, error: 'denied' })
    // Two instances (a new one per request) share the file.
    await github.createIssue(link, issue)
    const second = await fileGitHub(file, 'http://127.0.0.1:3999').createIssue(link, issue)
    assert.ok(second.ok && second.number === 2)
    const held = JSON.parse(readFileSync(file, 'utf8')) as { issue: { body: string } }[]
    assert.equal(held.length, 2)
    assert.equal(held[0]?.issue.body, 'Body')
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

void test('userRepositories maps the owner id, default branch and privacy', async () => {
  const { fetchImpl } = stub([
    { json: { access_token: 't' } },
    { json: { installations: [{ id: 99 }] } },
    {
      json: {
        repositories: [
          {
            ...repo(7, true),
            owner: { login: 'ada', id: 31337 },
            default_branch: 'trunk',
            private: true,
          },
        ],
      },
    },
  ])
  const result = await githubApp(config, fetchImpl).userRepositories('c', 99)
  assert.ok(result.ok)
  assert.deepEqual(
    result.repositories.map((one) => [one.ownerId, one.defaultBranch, one.private]),
    [[31337, 'trunk', true]],
  )
})

void test('createIssue: carries the repository details only when the answer has them', async () => {
  const { fetchImpl } = stub([
    { json: { token: 't' } },
    {
      status: 201,
      json: {
        number: 5,
        html_url: 'https://github.com/ada/demo-deck/issues/5',
        repository: { owner: { id: 31337 }, default_branch: 'trunk', private: true },
      },
    },
  ])
  const result = await githubApp(config, fetchImpl).createIssue(link, issue)
  assert.ok(result.ok)
  assert.deepEqual(result.details, { ownerId: 31337, defaultBranch: 'trunk', private: true })
})

void test('the four DECKS_GITHUB_APP_* secrets are production-only for this site', async () => {
  const { readFileSync } = await import('node:fs')
  const { productionOnly } = await import('../scripts/starter/workflow-secrets.mjs')
  const site = JSON.parse(readFileSync('site.config.json', 'utf8')) as Parameters<
    typeof productionOnly
  >[1]
  const names = ['ID', 'PRIVATE_KEY', 'CLIENT_ID', 'CLIENT_SECRET'].map(
    (n) => `DECKS_GITHUB_APP_${n}`,
  )
  const listed = (site.deploy as { productionOnlySecrets?: string[] }).productionOnlySecrets ?? []
  for (const name of names) {
    assert.ok(productionOnly(name, site), name)
    assert.ok(listed.includes(name), name)
  }
})
