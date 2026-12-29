import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { sql } from '@payloadcms/db-postgres'
import { getPayload } from 'payload'
import config from '../src/payload.config'
import { link, mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  payloadGcStore,
  payloadHoldingsStore,
} from '../src/modules/decks/adapters/payload/holdings-store'
import { payloadPublishStore } from '../src/modules/decks/adapters/payload/publish-store'
import { blobFiles, blobPath, putBlob } from '../src/modules/decks/adapters/files/blob-store'
import { MEDIA_BLOB_LOCK_KEY, withBlobLock } from '../src/modules/decks/adapters/payload/blob-lock'
import { collectMedia } from '../src/modules/decks/application/media-gc'
import type { FileMap, NewVersion } from '../src/modules/decks/application/publish'
import { chooseHandle, createDeck } from '../src/modules/decks/server'
import { closeAuth } from '../src/modules/accounts/server'
import * as holdingsMigration from '../src/migrations/20261229_000000_media_holdings'
import type { MediaRef } from '../src/modules/decks/domain/media'
import { present } from './support/present'
import { TEST_TAGS } from './support/in-memory-tags'

// The media holdings on the real database: the migration's backfill from `versions.files` (each
// distinct sha256 once per author), `held` scoped to its author and refreshing lastSeenAt,
// `addUnreferenced` in batches, and the unique (author, sha256) index. Then the media collection:
// its queries, its unlinks on a real blob directory, and the advisory lock that keeps it apart from
// a publish (two pool clients: the publish's shared lock blocks the collection's exclusive one).
if (!new URL(process.env['DATABASE_URL'] || '').pathname.endsWith('_test'))
  throw new Error('Base isolée _test requise')
const payload = await getPayload({ config })
const sha = (label: string) => createHash('sha256').update(label).digest('hex')
const ref = (label: string, size: number): MediaRef => ({ sha256: sha(label), size })
const pgCode = (error: unknown): unknown =>
  Reflect.get(Object(error), 'code') ??
  Reflect.get(Object(Reflect.get(Object(error), 'cause')), 'code')

/** A new author with one deck, one edition and the given versions (each a file name → ref map). */
async function authorWithVersions(name: string, versions: Record<string, MediaRef>[]) {
  const customer = await payload.create({
    collection: 'customers',
    data: { authUserId: randomUUID(), email: `${name}-${randomUUID().slice(0, 8)}@example.test` },
  })
  const author = await chooseHandle(payload, customer.id, `${name}-${randomUUID().slice(0, 8)}`)
  const { deck } = await createDeck(payload, customer.id, 'medias', TEST_TAGS)
  const edition = await payload.create({
    collection: 'editions',
    data: { deck: deck.id, code: 'fr' },
  })
  for (const [i, files] of versions.entries())
    await payload.create({
      collection: 'versions',
      data: {
        edition: edition.id,
        version: `v${i + 1}`,
        receivedAt: new Date().toISOString(),
        summary: { name: `Médias ${name}`, notes: 1 },
        files,
        deckJsonSha256: present(files['deck.json']).sha256,
      },
    })
  return author.id
}

try {
  const run = randomUUID()
  const m1 = ref(`m1-${run}`, 100)
  const m2 = ref(`m2-${run}`, 200)
  const m3 = ref(`m3-${run}`, 300)
  // Author A: two versions sharing m1, m1 under two names in the first one.
  const a = await authorWithVersions('media-a', [
    { 'deck.json': ref(`a-v1-${run}`, 10), 'a.mp3': m1, 'a-copy.mp3': m1, 'b.mp3': m2 },
    { 'deck.json': ref(`a-v2-${run}`, 11), 'a.mp3': m1, 'c.png': m3 },
  ])
  // Author B: one version sharing m1 and m3 with A.
  const b = await authorWithVersions('media-b', [
    {
      'deck.json': ref(`b-v1-${run}`, 12),
      'x.mp3': m1,
      'y.png': m3,
      // Not a sha256: the backfill skips it.
      'bad.mp3': { sha256: `NOT-A-HASH-${run}`, size: 5000 },
    },
  ])
  const A_BYTES = 10 + 11 + 100 + 200 + 300
  const B_BYTES = 12 + 100 + 300

  // The migration, down then up in a transaction: the table comes back filled from the versions,
  // each distinct sha256 once per author, referenced.
  {
    const transaction = present(await payload.db.beginTransaction())
    const session: unknown = Reflect.get(Object(payload.db.sessions), transaction)
    try {
      const db = Reflect.get(Object(present(session)), 'db') as typeof payload.db.drizzle
      await holdingsMigration.down({ db, payload, req: {} as never })
      const gone = await db.execute(sql`SELECT to_regclass('public.media_holdings') AS name`)
      assert.equal(gone.rows[0]?.['name'], null)
      await holdingsMigration.up({ db, payload, req: {} as never })
      const inTransaction = payloadHoldingsStore(payload, { transactionID: transaction })
      assert.equal(await inTransaction.heldBytes(a), A_BYTES)
      assert.equal(await inTransaction.heldBytes(b), B_BYTES)
      const rows = await db.execute(
        sql`SELECT count(*)::int AS n, bool_and(referenced) AS referenced FROM media_holdings WHERE author_id = ${a}`,
      )
      assert.deepEqual(rows.rows[0], { n: 5, referenced: true })
      const invalid = await db.execute(
        sql`SELECT count(*)::int AS n FROM media_holdings WHERE sha256 = ${`NOT-A-HASH-${run}`}`,
      )
      assert.equal(invalid.rows[0]?.['n'], 0)
    } finally {
      await payload.db.rollbackTransaction(transaction)
    }
  }

  // The backfill again, outside the transaction: idempotent, the same counts.
  await payload.db.drizzle.execute(holdingsMigration.backfillHoldingsSql)
  await payload.db.drizzle.execute(holdingsMigration.backfillHoldingsSql)
  const store = payloadHoldingsStore(payload)
  assert.equal(await store.heldBytes(a), A_BYTES)
  assert.equal(await store.heldBytes(b), B_BYTES)
  const skipped = await payload.db.drizzle.execute(
    sql`SELECT count(*)::int AS n FROM media_holdings WHERE author_id = ${b}`,
  )
  assert.equal(skipped.rows[0]?.['n'], 3)

  // `held`: only the author's own rows, and it refreshes their lastSeenAt.
  const old = '2000-01-01T00:00:00.000Z'
  await payload.db.drizzle.execute(
    sql`UPDATE media_holdings SET last_seen_at = ${old}::timestamptz WHERE sha256 = ${m1.sha256}`,
  )
  const seen = await store.held(a, [m1.sha256, m2.sha256, sha(`unknown-${run}`)])
  assert.deepEqual([...seen].sort(), [m1.sha256, m2.sha256].sort())
  assert.deepEqual([...(await store.held(b, [m2.sha256]))], [])
  assert.deepEqual([...(await store.held(a, []))], [])
  const lastSeen = async (author: number) =>
    new Date(
      String(
        (
          await payload.db.drizzle.execute(
            sql`SELECT last_seen_at FROM media_holdings WHERE author_id = ${author} AND sha256 = ${m1.sha256}`,
          )
        ).rows[0]?.['last_seen_at'],
      ),
    ).getTime()
  assert.ok((await lastSeen(a)) > Date.parse('2020-01-01'))
  assert.equal(await lastSeen(b), Date.parse(old))

  // `addUnreferenced`: 2 500 refs (three batches), one already held: 2 499 new rows, unreferenced.
  const many = [m1, ...Array.from({ length: 2499 }, (_, i) => ref(`many-${i}-${run}`, 1))]
  assert.equal(await store.addUnreferenced(a, many), 2499)
  assert.equal(await store.addUnreferenced(a, many), 0)
  assert.equal(await store.heldBytes(a), A_BYTES + 2499)
  const unreferenced = await payload.db.drizzle.execute(
    sql`SELECT count(*)::int AS n FROM media_holdings WHERE author_id = ${a} AND NOT referenced`,
  )
  assert.equal(unreferenced.rows[0]?.['n'], 2499)
  assert.equal(await store.addUnreferenced(b, []), 0)

  // `forget`: the author's rows of those sha256s go, referenced or not; another author's stay.
  const forgotten = present(many[1])
  await store.forget(a, [m3.sha256, forgotten.sha256, m3.sha256])
  assert.deepEqual(
    [...(await store.held(a, [m3.sha256, forgotten.sha256, m1.sha256]))],
    [m1.sha256],
  )
  assert.deepEqual([...(await store.held(b, [m3.sha256]))], [m3.sha256])
  assert.equal(await store.heldBytes(a), A_BYTES + 2499 - 300 - 1)
  await store.forget(a, [])
  // Back as they were (the backfill restores the referenced m3; the unreferenced one is re-sent).
  await payload.db.drizzle.execute(holdingsMigration.backfillHoldingsSql)
  assert.equal(await store.addUnreferenced(a, [forgotten]), 1)
  assert.equal(await store.heldBytes(a), A_BYTES + 2499)

  // The unique index refuses a second (author, sha256) row, however it is written.
  await assert.rejects(
    payload.db.drizzle.execute(
      sql`INSERT INTO media_holdings (author_id, sha256, size, referenced, last_seen_at) VALUES (${a}, ${m1.sha256}, 100, false, now())`,
    ),
    (error) => pgCode(error) === '23505',
  )

  // The same migration's job slug: in both task enums; down() takes only it out of them. Rolled
  // back.
  {
    const slugs = async (db: typeof payload.db.drizzle, type: string) =>
      (
        await db.execute<{ label: string }>(
          sql.raw(
            `SELECT enumlabel AS label FROM pg_enum WHERE enumtypid = '"public"."${type}"'::regtype ORDER BY enumsortorder`,
          ),
        )
      ).rows.map((row) => row.label)
    const types = ['enum_payload_jobs_task_slug', 'enum_payload_jobs_log_task_slug']
    const before = await Promise.all(types.map((type) => slugs(payload.db.drizzle, type)))
    for (const labels of before) assert.ok(labels.includes('decks-media-gc'))
    const transaction = present(await payload.db.beginTransaction())
    const session: unknown = Reflect.get(Object(payload.db.sessions), transaction)
    try {
      const db = Reflect.get(Object(present(session)), 'db') as typeof payload.db.drizzle
      await holdingsMigration.down({ db, payload, req: {} as never })
      for (const [i, type] of types.entries())
        assert.deepEqual(
          await slugs(db, type),
          present(before[i]).filter((label) => label !== 'decks-media-gc'),
        )
    } finally {
      await payload.db.rollbackTransaction(transaction)
    }
  }

  // The media collection's queries. `deleteStale` deletes only unreferenced holdings last seen
  // before the limit; `unused` keeps any sha256 some holding has, or some versions.files map names.
  {
    const gc = payloadGcStore(payload)
    const stale = ref(`stale-${run}`, 1)
    const fresh = ref(`fresh-${run}`, 1)
    const oldReferenced = ref(`old-referenced-${run}`, 1)
    await store.addUnreferenced(a, [stale, fresh, oldReferenced])
    const setSeen = (author: number, sha256: string, daysAgo: number, referenced = false) =>
      payload.db.drizzle.execute(sql`
        UPDATE media_holdings
        SET last_seen_at = now() - make_interval(days => ${daysAgo}), referenced = ${referenced}
        WHERE author_id = ${author} AND sha256 = ${sha256}`)
    await setSeen(a, stale.sha256, 8)
    await setSeen(a, fresh.sha256, 6)
    await setSeen(a, oldReferenced.sha256, 31, true)
    // The same file, expired for A, still held by B.
    const shared = ref(`shared-${run}`, 1)
    await store.addUnreferenced(a, [shared])
    await store.addUnreferenced(b, [shared])
    await setSeen(a, shared.sha256, 8)
    const deleted = await gc.deleteStale(new Date(Date.now() - 7 * 86_400_000))
    assert.ok(deleted.includes(stale.sha256))
    assert.ok(deleted.includes(shared.sha256))
    assert.ok(!deleted.includes(fresh.sha256))
    assert.ok(!deleted.includes(oldReferenced.sha256))
    const left = await payload.db.drizzle.execute(
      sql`SELECT author_id, sha256 FROM media_holdings WHERE sha256 IN (${stale.sha256}, ${fresh.sha256}, ${oldReferenced.sha256}, ${shared.sha256}) ORDER BY sha256, author_id`,
    )
    assert.deepEqual(
      left.rows.map((row) => `${String(row['author_id'])}:${String(row['sha256'])}`).sort(),
      [`${a}:${fresh.sha256}`, `${a}:${oldReferenced.sha256}`, `${b}:${shared.sha256}`].sort(),
    )
    // m2 is only in A's first version once its holding is gone: still used.
    await payload.db.drizzle.execute(sql`DELETE FROM media_holdings WHERE sha256 = ${m2.sha256}`)
    const nobody = sha(`nobody-${run}`)
    assert.deepEqual(
      await gc.unused([stale.sha256, shared.sha256, fresh.sha256, m2.sha256, nobody]),
      [stale.sha256, nobody],
    )
    assert.deepEqual(await gc.unused([]), [])
    assert.deepEqual(await gc.unused([fresh.sha256]), [])
  }

  // The exclusive lock waits at most its lock_timeout: behind a shared holder (another client),
  // a 300 ms timeout fails the run (55P03, lock_not_available) without running it; once the shared
  // lock is released, the exclusive one is taken at once.
  {
    let ran = false
    const started = Date.now()
    await withBlobLock(payload, 'shared', async () => {
      await assert.rejects(
        withBlobLock(
          payload,
          'exclusive',
          async () => {
            ran = true
          },
          { lockTimeout: '300ms' },
        ),
        (error) => pgCode(error) === '55P03',
      )
    })
    assert.equal(ran, false)
    assert.ok(Date.now() - started < 10_000, 'the timeout, not a long wait')
    assert.equal(await withBlobLock(payload, 'exclusive', async () => 'taken'), 'taken')
    // The pool's other clients keep the default lock_timeout.
    const shown = await payload.db.drizzle.execute(sql`SHOW lock_timeout`)
    assert.equal(shown.rows[0]?.['lock_timeout'], '0')
  }

  // The collection on real blobs, and the lock against a light publish (Review Focus 4).
  const dataDir = await mkdtemp(join(tmpdir(), 'media-gc-'))
  try {
    const blobs = blobFiles(dataDir)
    const publishStore = payloadPublishStore(payload)
    const collect = () =>
      withBlobLock(payload, 'exclusive', () =>
        collectMedia({ holdings: payloadGcStore(payload), blobs, clock: () => new Date() }),
      )
    const put = async (label: string) => {
      const source = join(dataDir, `source-${randomUUID()}`)
      await writeFile(source, `${label}-${run}`)
      const stored = await putBlob(dataDir, source)
      await rm(source)
      return stored
    }
    const exists = (sha256: string) =>
      stat(blobPath(dataDir, sha256)).then(
        () => true,
        () => false,
      )
    const age = async (sha256: string, ms: number) => {
      const when = new Date(Date.now() - ms)
      await utimes(blobPath(dataDir, sha256), when, when)
    }
    const expire = (author: number, sha256: string) =>
      payload.db.drizzle.execute(
        sql`UPDATE media_holdings SET last_seen_at = now() - interval '8 days' WHERE author_id = ${author} AND sha256 = ${sha256}`,
      )
    const rowOf = async (author: number, sha256: string) =>
      (
        await payload.db.drizzle.execute(
          sql`SELECT referenced FROM media_holdings WHERE author_id = ${author} AND sha256 = ${sha256}`,
        )
      ).rows[0]
    const waitingForTheLock = async () =>
      Number(
        (
          await payload.db.drizzle.execute(sql`
            SELECT count(*)::int AS n FROM pg_locks
            WHERE locktype = 'advisory' AND classid = 0 AND objid = ${MEDIA_BLOB_LOCK_KEY}
              AND objsubid = 1 AND NOT granted`)
        ).rows[0]?.['n'],
      )

    const customer = await payload.create({
      collection: 'customers',
      data: {
        authUserId: randomUUID(),
        email: `media-gc-${randomUUID().slice(0, 8)}@example.test`,
      },
    })
    const gcAuthor = (await chooseHandle(payload, customer.id, `media-gc-${run.slice(0, 8)}`)).id
    const { deck } = await createDeck(payload, customer.id, 'media-gc', TEST_TAGS)
    const version = (
      name: string,
      files: FileMap,
      move: { received: MediaRef[]; linked: string[]; expectedLatest: number | null },
    ): NewVersion => ({
      deck: deck.id,
      edition: 'fr',
      version: name,
      summary: {
        name: 'Media GC',
        description: null,
        languages: ['fr'],
        license: null,
        homepage: null,
        notes: 1,
        size: 0,
        search: 'media gc',
      },
      preview: { notetypes: [], notes: [], media: [], language: 'fr' },
      notes: [],
      notetypes: [],
      files,
      deckJsonSha256: present(files['deck.json']).sha256,
      contentSha256: `content of ${name}`,
      ...move,
    })

    // A publish holds the shared lock from keep() to record(); the collection, started meanwhile,
    // waits for it, then finds the holding referenced and keeps the blob.
    const linked = await put('linked ahead')
    await store.addUnreferenced(gcAuthor, [linked])
    await expire(gcAuthor, linked.sha256)
    await age(linked.sha256, 3 * 86_400_000)
    const deckV1 = ref(`gc deck.json v1-${run}`, 10)
    let collected: Awaited<ReturnType<typeof collect>> | undefined
    let collection: Promise<unknown> | undefined
    const outcome = await withBlobLock(payload, 'shared', async () => {
      collection = collect().then((counts) => {
        collected = counts
      })
      for (let i = 0; i < 100 && (await waitingForTheLock()) === 0; i++)
        await new Promise((done) => setTimeout(done, 50))
      assert.equal(await waitingForTheLock(), 1, 'the collection waits for the shared lock')
      await new Promise((done) => setTimeout(done, 200))
      assert.equal(collected, undefined, 'the collection has not run')
      const recorded = await publishStore.record(
        version(
          'v1',
          { 'deck.json': deckV1, 'media/linked.png': linked },
          { received: [deckV1], linked: [linked.sha256], expectedLatest: null },
        ),
      )
      assert.equal(collected, undefined, 'still waiting while the window is open')
      return recorded
    })
    assert.equal(outcome, 'created')
    await collection
    assert.ok(collected)
    assert.deepEqual(await rowOf(gcAuthor, linked.sha256), { referenced: true })
    assert.ok(await exists(linked.sha256), 'the referenced blob is kept')
    const v1 = present(present(await publishStore.edition(deck.id, 'fr')).latest)

    // The collection first: the expired holding and its blob go. A workspace's hard link keeps
    // the bytes, but the record that relied on the holding gives 'holding_gone'.
    const late = await put('linked, collected first')
    await store.addUnreferenced(gcAuthor, [late])
    await expire(gcAuthor, late.sha256)
    const workspace = join(dataDir, 'tmp', `edition-${randomUUID()}`, 'media')
    await mkdir(workspace, { recursive: true })
    await link(blobPath(dataDir, late.sha256), join(workspace, 'late.png'))
    const first = await collect()
    assert.ok(first.holdingsDeleted >= 1 && first.blobsDeleted >= 1, JSON.stringify(first))
    assert.equal(await rowOf(gcAuthor, late.sha256), undefined)
    assert.equal(await exists(late.sha256), false, 'the blob is unlinked')
    assert.equal(
      await readFile(join(workspace, 'late.png'), 'utf8'),
      `linked, collected first-${run}`,
    )
    const deckV2 = ref(`gc deck.json v2-${run}`, 11)
    assert.equal(
      await withBlobLock(payload, 'shared', () =>
        publishStore.record(
          version(
            'v2',
            { 'deck.json': deckV2, 'media/late.png': late },
            { received: [deckV2], linked: [late.sha256], expectedLatest: v1.id },
          ),
        ),
      ),
      'holding_gone',
    )

    // The orphan sweep: a file with no holding goes after 24 hours, not before; a file a version
    // names but no holding has (as an old container records it during a deploy) gets its holding
    // from the backfill, and stays; a referenced holding long unseen keeps its blob.
    const orphanOld = await put('orphan 25h')
    const orphanYoung = await put('orphan 23h')
    await age(orphanOld.sha256, 25 * 3_600_000)
    await age(orphanYoung.sha256, 23 * 3_600_000)
    await age(linked.sha256, 40 * 86_400_000)
    await payload.db.drizzle.execute(
      sql`UPDATE media_holdings SET last_seen_at = now() - interval '31 days' WHERE author_id = ${gcAuthor} AND sha256 = ${linked.sha256}`,
    )
    const inVersionOnly = await put('in a version only')
    await age(inVersionOnly.sha256, 40 * 86_400_000)
    await payload.db.drizzle.execute(sql`
      UPDATE versions SET files = files || jsonb_build_object('media/kept.png', jsonb_build_object('sha256', ${inVersionOnly.sha256}::text, 'size', ${inVersionOnly.size}::int))
      WHERE id = ${v1.id}`)
    assert.equal(await rowOf(gcAuthor, inVersionOnly.sha256), undefined, 'no holding yet')
    const swept = await collect()
    assert.ok(swept.orphansDeleted >= 1, JSON.stringify(swept))
    assert.ok(swept.holdingsBackfilled >= 1, JSON.stringify(swept))
    assert.deepEqual(await rowOf(gcAuthor, inVersionOnly.sha256), { referenced: true })
    assert.equal(await exists(orphanOld.sha256), false)
    assert.equal(await exists(orphanYoung.sha256), true)
    assert.equal(await exists(inVersionOnly.sha256), true)
    assert.equal(await exists(linked.sha256), true)
    assert.deepEqual(await rowOf(gcAuthor, linked.sha256), { referenced: true })
  } finally {
    await rm(dataDir, { recursive: true, force: true })
  }

  console.log('decks.media.integration: OK')
} finally {
  await closeAuth()
  await payload.destroy()
}
