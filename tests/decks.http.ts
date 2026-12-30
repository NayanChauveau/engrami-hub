import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { getPayload } from 'payload'
import config from '../src/payload.config'
import { blobPath } from '../src/modules/decks/adapters/files/blob-store'
import { payloadHoldingsStore } from '../src/modules/decks/adapters/payload/holdings-store'
import { PUBLISH_RATE } from '../src/modules/decks/composition'
import { chooseHandle, createDeck, regenerateToken, revokeToken } from '../src/modules/decks/server'
import { archive, deckJson, editionArchive, MEDIA, sha256 } from './support/deck-archive'
import { present } from './support/present'
import { TEST_TAGS } from './support/in-memory-tags'

// The publish API on the production build (tests/run.mjs: HUB_MAX_UPLOAD_BYTES = 1 MiB, the
// checker from vendor/engrami). Tokens and archives are made here; the admin's approval goes
// through the Local API (the admin screens come later).
if (!new URL(process.env['DATABASE_URL'] || '').pathname.endsWith('_test'))
  throw new Error('Une base isolée finissant par _test est requise.')
const origin = present(process.env['TEST_ORIGIN'])
const dataDir = present(process.env['HUB_DATA_DIR'])
const maxUpload = Number(present(process.env['HUB_MAX_UPLOAD_BYTES']))
const payload = await getPayload({ config })

/** A customer with a handle, and a deck with its token. */
async function author(handle: string, deckId: string) {
  const customer = await payload.create({
    collection: 'customers',
    data: {
      authUserId: randomUUID(),
      email: `${handle}-${randomBytes(3).toString('hex')}@example.test`,
    },
    overrideAccess: true,
  })
  const { id: authorId } = await chooseHandle(payload, customer.id, handle)
  const { deck } = await createDeck(payload, customer.id, deckId, TEST_TAGS)
  const token = await regenerateToken(payload, customer.id, deckId)
  return { customerId: customer.id, authorId, deck, token }
}

interface Answer {
  status: number
  retryAfter: string | null
  type: string
  text: string
  json: {
    status: string
    version: string
    notes: number
    warnings: string[]
    errors: { where: string; message: string }[]
  }
}

async function publish(
  edition: string,
  body: Buffer | ReadableStream<Uint8Array> | null,
  token: string | null,
): Promise<Answer> {
  const response = await fetch(`${origin}/api/envois/publish/${encodeURIComponent(edition)}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/gzip',
      ...(token === null ? {} : { Authorization: `Bearer ${token}` }),
    },
    ...(body === null ? {} : { body, duplex: 'half' }),
  } as RequestInit)
  const text = await response.text()
  const type = response.headers.get('content-type') ?? ''
  assert.match(
    type,
    /^application\/json/,
    `JSON answer (${response.status}): ${text.slice(0, 200)}`,
  )
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  // Never a stack, a server path or the token.
  assert.ok(!text.includes(dataDir), text)
  assert.ok(!/\bat .+\.(js|ts):\d+/.test(text), text)
  if (token) assert.ok(!text.includes(token), 'token echoed')
  const json = JSON.parse(text) as Answer['json']
  assert.equal(typeof json.version, 'string')
  assert.equal(typeof json.notes, 'number')
  assert.ok(Array.isArray(json.warnings) && Array.isArray(json.errors))
  return {
    status: response.status,
    retryAfter: response.headers.get('retry-after'),
    type,
    text,
    json,
  }
}

const versionsOf = async (deck: number) => {
  const editions = await payload.find({
    collection: 'editions',
    where: { deck: { equals: deck } },
    overrideAccess: true,
    depth: 0,
  })
  const ids = editions.docs.map((doc) => doc.id)
  return (
    await payload.find({
      collection: 'versions',
      where: { edition: { in: ids } },
      overrideAccess: true,
      depth: 0,
      sort: 'id',
      pagination: false,
    })
  ).docs
}

try {
  const alice = await author('alice', 'verbs')
  const v1 = deckJson({ version: '2026-11-26-v1' })

  // A valid publish of a pending deck: 200, pending review, files stored by content.
  {
    const answer = await publish('en', await editionArchive(v1), alice.token)
    assert.equal(answer.status, 200, answer.text)
    assert.deepEqual(answer.json, {
      status: 'pending_review',
      version: '2026-11-26-v1',
      notes: 1,
      warnings: [],
      errors: [],
    })
    const version = present((await versionsOf(alice.deck.id))[0])
    assert.equal(version.version, '2026-11-26-v1')
    const text = JSON.stringify(v1)
    assert.equal(version.deckJsonSha256, sha256(text))
    assert.deepEqual(version.files, {
      'deck.json': { sha256: sha256(text), size: Buffer.byteLength(text) },
      'media/a.png': { sha256: sha256(MEDIA), size: MEDIA.length },
    })
    assert.ok(existsSync(blobPath(dataDir, sha256(text))))
    assert.ok(existsSync(blobPath(dataDir, sha256(MEDIA))))
    const edition = (
      await payload.find({
        collection: 'editions',
        where: { deck: { equals: alice.deck.id } },
        overrideAccess: true,
        depth: 0,
      })
    ).docs[0]
    assert.ok(edition)
    assert.equal(edition.code, 'en')
    assert.equal(edition.latestVersion, version.id)
  }

  // The same version and content again (a re-run of CI): already published, nothing created.
  {
    const answer = await publish('en', await editionArchive(v1), alice.token)
    assert.equal(answer.status, 200, answer.text)
    assert.equal(answer.json.status, 'already_published')
    assert.equal(answer.json.version, '2026-11-26-v1')
    assert.equal((await versionsOf(alice.deck.id)).length, 1)
  }

  // The same version with other content: 409.
  {
    const changed = deckJson({ version: '2026-11-26-v1', note: { tags: ['changed'] } })
    const answer = await publish('en', await editionArchive(changed), alice.token)
    assert.equal(answer.status, 409, answer.text)
    assert.equal(answer.json.status, 'rejected')
    assert.match(present(answer.json.errors[0]).message, /already exists with different content/)
    assert.equal((await versionsOf(alice.deck.id)).length, 1)
  }

  // An administrator approves the deck: the next version is published.
  {
    await payload.update({
      collection: 'decks',
      id: alice.deck.id,
      data: { status: 'approved' },
      overrideAccess: true,
    })
    const answer = await publish(
      'en',
      await editionArchive(deckJson({ version: '2026-11-26-v2', note: { tags: ['v2'] } })),
      alice.token,
    )
    assert.equal(answer.status, 200, answer.text)
    assert.equal(answer.json.status, 'published')
  }

  // A field added at the end: published, with a warning.
  {
    const answer = await publish(
      'en',
      await editionArchive(
        deckJson({ version: '2026-11-26-v3', fields: ['Front', 'Back', 'Extra'] }),
      ),
      alice.token,
    )
    assert.equal(answer.status, 200, answer.text)
    assert.equal(answer.json.status, 'published')
    assert.equal(answer.json.warnings.length, 1)
    assert.match(answer.json.warnings[0] ?? '', /basic.*Extra.*full sync/)
  }

  // A field removed from a notetype: 409, with the rule.
  {
    const answer = await publish(
      'en',
      await editionArchive(deckJson({ version: '2026-11-26-v4', fields: ['Front', 'Back'] })),
      alice.token,
    )
    assert.equal(answer.status, 409, answer.text)
    assert.equal(answer.json.errors[0]?.where, 'notetypes: basic')
    assert.match(present(answer.json.errors[0]).message, /create a new notetype/)
    assert.deepEqual(
      (await versionsOf(alice.deck.id)).map((version) => version.version),
      ['2026-11-26-v1', '2026-11-26-v2', '2026-11-26-v3'],
    )
  }

  // Two simultaneous publishes of the same new version: one row, both succeed.
  {
    const body = await editionArchive(
      deckJson({
        version: '2026-11-26-v5',
        fields: ['Front', 'Back', 'Extra'],
        note: { tags: ['v5'] },
      }),
    )
    const answers = await Promise.all([
      publish('en', body, alice.token),
      publish('en', body, alice.token),
    ])
    assert.deepEqual(
      answers.map((answer) => answer.status),
      [200, 200],
      answers.map((answer) => answer.text).join('\n'),
    )
    assert.deepEqual(answers.map((answer) => answer.json.status).sort(), [
      'already_published',
      'published',
    ])
    assert.equal(
      (await versionsOf(alice.deck.id)).filter((version) => version.version === '2026-11-26-v5')
        .length,
      1,
    )
  }

  // Two different new versions at once: both recorded (the loser judged again against the
  // winner), and the edition's latest version is the one received last.
  {
    const fields = ['Front', 'Back', 'Extra']
    const answers = await Promise.all([
      publish(
        'en',
        await editionArchive(
          deckJson({ version: '2026-11-26-v6', fields, note: { tags: ['v6'] } }),
        ),
        alice.token,
      ),
      publish(
        'en',
        await editionArchive(
          deckJson({ version: '2026-11-26-v7', fields, note: { tags: ['v7'] } }),
        ),
        alice.token,
      ),
    ])
    assert.deepEqual(
      answers.map((answer) => [answer.status, answer.json.status]),
      [
        [200, 'published'],
        [200, 'published'],
      ],
      answers.map((answer) => answer.text).join('\n'),
    )
    const versions = await versionsOf(alice.deck.id)
    const last = present(versions.at(-1))
    assert.deepEqual(
      versions
        .slice(-2)
        .map((version) => version.version)
        .sort(),
      ['2026-11-26-v6', '2026-11-26-v7'],
    )
    const edition = present(
      (
        await payload.find({
          collection: 'editions',
          where: { deck: { equals: alice.deck.id } },
          overrideAccess: true,
          depth: 0,
        })
      ).docs[0],
    )
    assert.equal(edition.latestVersion, last.id)

    // A commit that changes only the README: a new version stamp, the content of the latest
    // version. Unchanged, with that version, and nothing recorded.
    const tag = last.version.slice(-2)
    const same = await publish(
      'en',
      await editionArchive(deckJson({ version: '2026-11-26-v8', fields, note: { tags: [tag] } })),
      alice.token,
    )
    assert.equal(same.status, 200, same.text)
    assert.equal(same.json.status, 'unchanged')
    assert.equal(same.json.version, last.version)
    assert.equal((await versionsOf(alice.deck.id)).length, versions.length)
  }

  // Refusals, on another deck (its own rate limit window).
  const bob = await author('bob', 'nouns')
  const nouns = (options: Parameters<typeof deckJson>[0] = {}) =>
    deckJson({ id: 'nouns', ...options })

  // A wrong token, no token, a revoked token: 401.
  {
    for (const token of [`enk_${'A'.repeat(43)}`, 'not-a-token', null]) {
      const answer = await publish('en', await editionArchive(nouns()), token)
      assert.equal(answer.status, 401, answer.text)
      assert.equal(answer.json.errors[0]?.where, 'token')
    }
    const carol = await author('carol', 'idioms')
    await revokeToken(payload, carol.customerId, 'idioms')
    const answer = await publish(
      'en',
      await editionArchive(deckJson({ id: 'idioms' })),
      carol.token,
    )
    assert.equal(answer.status, 401, answer.text)
  }

  // Trapped archives: 422.
  {
    for (const body of [
      await archive([{ name: '../evil.txt', body: 'x' }]),
      await archive([{ name: 'deck.json', type: 'symlink', linkname: '/etc/passwd' }]),
      await editionArchive(nouns(), [{ name: 'run.sh', body: 'echo' }]),
      Buffer.from('this is not a tar.gz'),
    ]) {
      const answer = await publish('en', body, bob.token)
      assert.equal(answer.status, 422, answer.text)
      assert.equal(answer.json.errors[0]?.where, 'archive')
    }
  }

  // An invalid deck.json: 422, each error with where it is.
  {
    const broken = nouns({ note: { guid: undefined, tags: ['two words'] } })
    const answer = await publish('en', await editionArchive(broken), bob.token)
    assert.equal(answer.status, 422, answer.text)
    assert.ok(answer.json.errors.length >= 2, answer.text)
    assert.ok(
      answer.json.errors.some((error) => error.where.startsWith('notes[0]')),
      answer.text,
    )
    assert.ok(answer.json.errors.every((error) => error.message.length > 0))
  }

  // Another deck's id with this token (point 3): 409. Another edition than the URL's: 409.
  {
    const answer = await publish('en', await editionArchive(deckJson()), bob.token)
    assert.equal(answer.status, 409, answer.text)
    assert.equal(answer.json.errors[0]?.where, 'deck.id')
    assert.equal((await versionsOf(alice.deck.id)).length, 6)
    const other = await publish('fr', await editionArchive(nouns()), bob.token)
    assert.equal(other.status, 409, other.text)
    assert.equal(other.json.errors[0]?.where, 'deck.edition')
  }

  // "dev": 422.
  {
    const answer = await publish('en', await editionArchive(nouns({ version: 'dev' })), bob.token)
    assert.equal(answer.status, 422, answer.text)
    assert.equal(answer.json.errors[0]?.where, 'deck.version')
  }

  // A body over HUB_MAX_UPLOAD_BYTES: 413, declared or streamed without a length.
  {
    const big = randomBytes(maxUpload + 1)
    const declared = await publish('en', big, bob.token)
    assert.equal(declared.status, 413, declared.text)
    const streamed = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let at = 0; at < big.length; at += 64 * 1024)
          controller.enqueue(new Uint8Array(big.subarray(at, at + 64 * 1024)))
        controller.close()
      },
    })
    const chunked = await publish('en', streamed, bob.token)
    assert.equal(chunked.status, 413, chunked.text)
  }
  assert.equal((await versionsOf(bob.deck.id)).length, 0)

  // A hidden deck: 410.
  {
    const dave = await author('dave', 'phrases')
    await payload.update({
      collection: 'decks',
      id: dave.deck.id,
      data: { status: 'hidden', hiddenReason: 'test' },
      overrideAccess: true,
    })
    const answer = await publish(
      'en',
      await editionArchive(deckJson({ id: 'phrases' })),
      dave.token,
    )
    assert.equal(answer.status, 410, answer.text)
  }

  // The per-deck rate limit: 120 requests per 10 minutes, then 429 with Retry-After.
  {
    assert.equal(PUBLISH_RATE.limit, 120)
    const eve = await author('eve', 'quotes')
    const garbage = Buffer.from('not an archive')
    for (let i = 0; i < PUBLISH_RATE.limit; i++) {
      const answer = await publish('en', garbage, eve.token)
      assert.equal(answer.status, 422, answer.text)
    }
    const limited = await publish('en', garbage, eve.token)
    assert.equal(limited.status, 429, limited.text)
    assert.equal(limited.json.errors[0]?.where, 'rate')
    assert.ok(Number(limited.retryAfter) > 0, String(limited.retryAfter))
  }

  // Quotas (403): a pending deck receives at most 3 versions, an author stores at most 2 GiB.
  {
    const quinn = await author('quinn', 'limits')
    const limits = (version: string) =>
      deckJson({ id: 'limits', version, note: { tags: [version.slice(-2)] } })
    for (const n of [1, 2, 3]) {
      const answer = await publish(
        'en',
        await editionArchive(limits(`2026-11-26-q${n}`)),
        quinn.token,
      )
      assert.equal(answer.status, 200, answer.text)
      assert.equal(answer.json.status, 'pending_review')
    }
    const fourth = await publish('en', await editionArchive(limits('2026-11-26-q4')), quinn.token)
    assert.equal(fourth.status, 403, fourth.text)
    assert.equal(fourth.json.status, 'rejected')
    assert.equal(fourth.json.errors[0]?.where, 'quota')
    assert.match(present(fourth.json.errors[0]).message, /awaits approval/)
    assert.equal((await versionsOf(quinn.deck.id)).length, 3)
    // A re-run of a received version is still recognised.
    const rerun = await publish('en', await editionArchive(limits('2026-11-26-q2')), quinn.token)
    assert.equal(rerun.json.status, 'already_published', rerun.text)

    // Approved, the deck publishes again until the author's held bytes reach 2 GiB: the author
    // holds nearly 2 GiB through another deck (its files counted, not on disk).
    await payload.update({
      collection: 'decks',
      id: quinn.deck.id,
      data: { status: 'approved' },
      overrideAccess: true,
    })
    const huge = 2 * 1024 ** 3 - 1024
    await payloadHoldingsStore(payload).addUnreferenced(quinn.authorId, [
      { sha256: sha256('h'), size: 1024 },
      { sha256: sha256('b'), size: huge - 1024 },
    ])
    const over = await publish('en', await editionArchive(limits('2026-11-26-q5')), quinn.token)
    assert.equal(over.status, 403, over.text)
    assert.equal(over.json.errors[0]?.where, 'quota')
    assert.match(present(over.json.errors[0]).message, /per author/)
    assert.equal((await versionsOf(quinn.deck.id)).length, 3)
  }

  // Media sent ahead (POST /api/publish-missing, POST /api/publish-media), then a light edition.
  {
    const mona = await author('mona', 'sounds')
    const post = async (path: string, body: string | Buffer, type: string, token = mona.token) => {
      const response = await fetch(`${origin}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': type, Authorization: `Bearer ${token}` },
        body,
        duplex: 'half',
      } as RequestInit)
      const text = await response.text()
      assert.ok(!text.includes(dataDir), text)
      assert.ok(!text.includes(token), 'token echoed')
      return { status: response.status, text, cache: response.headers.get('cache-control') }
    }
    const missing = async (media: { sha256: string; size: number }[]) => {
      const answer = await post(
        '/api/publish-missing',
        JSON.stringify({ media }),
        'application/json',
      )
      assert.equal(answer.status, 200, answer.text)
      assert.equal(answer.cache, 'private, no-store')
      return (JSON.parse(answer.text) as { missing: string[] }).missing
    }
    const chunk = (members: { name: string; body: Buffer }[]) =>
      archive(members).then((body) => post('/api/envois/publish-media', body, 'application/gzip'))
    const OTHER = Buffer.from('a second media file, sent ahead')
    const refs = [
      { sha256: sha256(MEDIA), size: MEDIA.length },
      { sha256: sha256(OTHER), size: OTHER.length },
    ]

    // 50 000 entries (about 5 MB) are one query; above 8 MiB the body is refused.
    const many = Array.from({ length: 50_000 }, (_, i) => ({ sha256: sha256(`m${i}`), size: 1 }))
    assert.equal((await missing(many)).length, 50_000)
    const huge = await post('/api/publish-missing', 'x'.repeat(8_388_609), 'application/json')
    assert.equal(huge.status, 413, huge.text)
    assert.deepEqual(
      await missing(refs),
      refs.map((ref) => ref.sha256),
    )

    // A file whose bytes are not its name: 422, nothing stored.
    const liar = sha256('not these bytes')
    const refused = await chunk([{ name: liar, body: OTHER }])
    assert.equal(refused.status, 422, refused.text)
    assert.ok(!existsSync(blobPath(dataDir, liar)))

    // A chunk of two files: stored, then held (no longer missing).
    const stored = await chunk([
      { name: sha256(MEDIA), body: MEDIA },
      { name: sha256(OTHER), body: OTHER },
    ])
    assert.equal(stored.status, 200, stored.text)
    assert.equal(stored.cache, 'private, no-store')
    assert.deepEqual(JSON.parse(stored.text), {
      status: 'stored',
      received: 2,
      new: 2,
      errors: [],
    })
    assert.deepEqual(await missing(refs), [])

    // A light edition lists both and sends neither: published, and both media are served.
    const deck = deckJson({
      id: 'sounds',
      version: '2026-12-26-light',
      note: { fields: { Front: '<img src="a.png">', Back: '<img src="b.png">' } },
    })
    deck.media = [
      { filename: 'a.png', ...present(refs[0]) },
      { filename: 'b.png', ...present(refs[1]) },
    ]
    const light = await publish(
      'en',
      await archive([{ name: 'deck.json', body: JSON.stringify(deck) }]),
      mona.token,
    )
    assert.equal(light.status, 200, light.text)
    assert.equal(light.json.status, 'pending_review')
    for (const [file, bytes] of [
      ['a.png', MEDIA],
      ['b.png', OTHER],
    ] as const) {
      const served = await fetch(`${origin}/d/mona/sounds/en/media/${file}`)
      assert.equal(served.status, 200, file)
      assert.deepEqual(Buffer.from(await served.arrayBuffer()), bytes, file)
    }
  }

  // POST /api/publish-token: a malformed OIDC token is refused before any key fetch (no network).
  {
    const exchange = (body: string, type = 'application/json') =>
      fetch(`${origin}/api/publish-token`, {
        method: 'POST',
        headers: { 'Content-Type': type },
        body,
      })
    const bad = await exchange(JSON.stringify({ oidc: 'not-a-jwt', deck: 'demo-deck' }))
    const text = await bad.text()
    assert.equal(bad.status, 401, text)
    assert.equal(bad.headers.get('cache-control'), 'private, no-store')
    assert.match(bad.headers.get('content-type') ?? '', /^application\/json/)
    const json = JSON.parse(text) as { status: string; errors: { where: string }[] }
    assert.equal(json.status, 'rejected')
    assert.equal(json.errors[0]?.where, 'oidc')
    assert.ok(!text.includes('not-a-jwt'), 'OIDC token echoed')
    assert.equal((await exchange('{}', 'text/plain')).status, 415)
    assert.equal((await exchange('x'.repeat(16 * 1024 + 1))).status, 413)
  }

  // Every temporary directory is gone, success or refusal.
  assert.deepEqual(await readdir(`${dataDir}/tmp`), [])
  console.log(
    'Publication : jetons, archives, vérificateur, versions, concurrence, quotas, 401/403/409/410/413/422.',
  )
} finally {
  await payload.destroy()
}
