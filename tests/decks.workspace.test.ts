import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable, Writable } from 'node:stream'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'
import { after, test } from 'node:test'
import { blobPath, putBlob } from '../src/modules/decks/adapters/files/blob-store'
import { declaredEdition } from '../src/modules/decks/adapters/files/declared-edition'
import { mediaChunkWorkspace } from '../src/modules/decks/adapters/files/media-chunk'
import {
  EDITION_LIMITS,
  extractEdition,
  type ExtractError,
} from '../src/modules/decks/adapters/files/extract'
import {
  discardBound,
  editionWorkspace,
  MAX_DECK_JSON_BYTES,
  UPLOAD_DEADLINE_MS,
  UploadAborted,
  type Upload,
} from '../src/modules/decks/adapters/files/workspace'
import {
  CHECKER_MAX_MEMORY_BYTES,
  CheckerError,
  CheckerOutOfMemory,
  pythonChecker,
  type CheckIssue,
  type EngramiChecker,
} from '../src/modules/decks/adapters/python/checker'
import {
  DEFAULT_MAX_UPLOAD_BYTES,
  hubDataDir,
  maxUploadBytes,
} from '../src/modules/decks/composition'
import { present } from './support/present'
import { archive, deckJson, editionArchive, MEDIA, sha256 } from './support/deck-archive'

const roots: string[] = []
after(async () => {
  for (const root of roots) await rm(root, { recursive: true, force: true })
})
async function dataDir() {
  const root = await mkdtemp(join(tmpdir(), 'decks-workspace-'))
  roots.push(root)
  return root
}

/** Records the dist directory it is given, answers the scripted issues. */
function fakeChecker(issues: (dist: string) => CheckIssue[] = () => []) {
  const seen: { dist?: string; compat?: [string, string] } = {}
  const checker: EngramiChecker = {
    check: async (dist) => {
      seen.dist = dist
      return issues(dist)
    },
    compat: async (previous, next) => {
      seen.compat = [previous, next]
      return []
    },
  }
  return { checker, seen }
}

const upload = (data: Buffer, declared: number | null = data.length): Upload => ({
  body: Readable.from([data]),
  declaredLength: declared,
})

function workspace(
  dir: string,
  data: Buffer,
  options: { max?: number; declared?: number | null } = {},
) {
  const fake = fakeChecker()
  const ws = editionWorkspace({
    dataDir: dir,
    maxUploadBytes: options.max ?? 1024 * 1024,
    upload: upload(data, options.declared === undefined ? data.length : options.declared),
    checker: fake.checker,
  })
  return { ws, seen: fake.seen }
}

void test('the upload limit comes from HUB_MAX_UPLOAD_BYTES, else site.config.json', () => {
  assert.equal(maxUploadBytes({ HUB_MAX_UPLOAD_BYTES: '2048' }), 2048)
  assert.equal(maxUploadBytes({}), DEFAULT_MAX_UPLOAD_BYTES)
  assert.throws(() => maxUploadBytes({ HUB_MAX_UPLOAD_BYTES: '-1' }))
  assert.throws(() => maxUploadBytes({ HUB_MAX_UPLOAD_BYTES: 'big' }))
})

void test('a valid edition is unpacked under dist/<edition>, hashed, kept, then removed', async () => {
  const dir = await dataDir()
  const deck = deckJson()
  const { ws, seen } = workspace(dir, await editionArchive(deck))
  assert.equal(await ws.receive(), 'ok')
  assert.deepEqual(await ws.unpack('en'), [])
  assert.deepEqual(await ws.check(), [])
  assert.match(seen.dist ?? '', /\/tmp\/publish-[0-9a-f-]+\/dist$/)
  assert.deepEqual(await readdir(seen.dist ?? ''), ['en'])
  assert.deepEqual(await ws.deckJson(), deck)
  const files = await ws.files()
  const text = JSON.stringify(deck)
  assert.deepEqual(files, {
    'deck.json': { sha256: sha256(text), size: Buffer.byteLength(text) },
    'media/a.png': { sha256: sha256(MEDIA), size: MEDIA.length },
  })
  await ws.keep()
  assert.equal(await readFile(blobPath(dir, sha256(MEDIA)), 'utf8'), MEDIA.toString())
  await ws.compat(sha256('previous'))
  assert.equal(present(seen.compat)[0], blobPath(dir, sha256('previous')))
  assert.match(present(seen.compat)[1], /\/dist\/en\/deck\.json$/)
  await ws.dispose()
  assert.deepEqual(await readdir(join(dir, 'tmp')), [])
})

void test('a body a little over the limit is read to its end before the 413, never kept', async () => {
  // The client then reads the answer instead of a closed connection (min(2 × max, max + 16 MiB)).
  assert.equal(discardBound(1000), 2000)
  assert.equal(discardBound(100 * 1024 * 1024), 116 * 1024 * 1024)
  const dir = await dataDir()
  const data = Buffer.alloc(1500, 1)
  for (const declared of [data.length, null]) {
    const fake = fakeChecker()
    const body = Readable.from([data.subarray(0, 700), data.subarray(700)])
    const ws = editionWorkspace({
      dataDir: dir,
      maxUploadBytes: 1000,
      upload: { body, declaredLength: declared },
      checker: fake.checker,
    })
    assert.equal(await ws.receive(), 'too_large')
    assert.ok(body.readableEnded, `read to its end (declared ${String(declared)})`)
    assert.ok(!body.destroyed || body.readableEnded)
    await ws.dispose()
  }
  assert.deepEqual(await readdir(join(dir, 'tmp')), [])
})

void test('a body far over the limit is cut, not read', async () => {
  const dir = await dataDir()
  for (const declared of [4096, null]) {
    const fake = fakeChecker()
    // A body with no end: only cutting it stops the upload.
    const body = Readable.from(
      (function* () {
        for (;;) yield Buffer.alloc(1024, 1)
      })(),
    )
    const ws = editionWorkspace({
      dataDir: dir,
      maxUploadBytes: 1000,
      upload: { body, declaredLength: declared },
      checker: fake.checker,
    })
    assert.equal(await ws.receive(), 'too_large')
    assert.ok(body.destroyed && !body.readableEnded, `cut (declared ${String(declared)})`)
    await ws.dispose()
  }
  assert.deepEqual(await readdir(join(dir, 'tmp')), [])
})

void test('a body over the limit is too large, declared or streamed', async () => {
  const dir = await dataDir()
  const data = Buffer.alloc(4096, 1)
  // Declared: refused before anything is written.
  const declared = workspace(dir, data, { max: 1000 })
  assert.equal(await declared.ws.receive(), 'too_large')
  await declared.ws.dispose()
  // Not declared (chunked): refused while it streams.
  const streamed = workspace(dir, data, { max: 1000, declared: null })
  assert.equal(await streamed.ws.receive(), 'too_large')
  await streamed.ws.dispose()
  // A lying Content-Length does not help.
  const lying = workspace(dir, data, { max: 1000, declared: 10 })
  assert.equal(await lying.ws.receive(), 'too_large')
  await lying.ws.dispose()
  assert.deepEqual(await readdir(join(dir, 'tmp')), [])
})

void test('the layout is deck.json and media/<file>, nothing else', async () => {
  const dir = await dataDir()
  const cases: [Parameters<typeof archive>[0], RegExp][] = [
    [
      [
        { name: 'deck.json', body: '{}' },
        { name: 'notes.txt', body: 'x' },
      ],
      /"notes\.txt"/,
    ],
    [
      [
        { name: 'deck.json', body: '{}' },
        { name: 'media/sub/a.png', body: 'x' },
      ],
      /"media\/sub"/,
    ],
    [[{ name: 'media/a.png', body: 'x' }], /deck\.json is missing/],
    [[{ name: 'deck.json', type: 'directory' }], /"deck\.json"/],
    [[{ name: 'en/deck.json', body: '{}' }], /"en"/],
  ]
  for (const [members, message] of cases) {
    const { ws } = workspace(dir, await archive(members))
    assert.equal(await ws.receive(), 'ok')
    const issues = await ws.unpack('en')
    assert.ok(issues.length > 0, JSON.stringify(members))
    assert.ok(issues.every((issue) => issue.where === 'archive'))
    assert.ok(
      issues.some((issue) => message.test(issue.message)),
      JSON.stringify(issues),
    )
    await ws.dispose()
  }
  assert.deepEqual(await readdir(join(dir, 'tmp')), [])
})

void test('an unsafe or broken archive gives the extraction message, no server path', async () => {
  const dir = await dataDir()
  for (const data of [
    await archive([{ name: '../evil', body: 'x' }]),
    await archive([{ name: 'deck.json', type: 'symlink', linkname: '/etc/passwd' }]),
    Buffer.from('not an archive'),
  ]) {
    const { ws } = workspace(dir, data)
    await ws.receive()
    const issues = await ws.unpack('en')
    assert.equal(issues.length, 1)
    assert.equal(issues[0]?.where, 'archive')
    assert.ok(!present(issues[0]).message.includes(dir))
    await ws.dispose()
  }
})

void test('the edition directory is named after deck.edition, so a mismatch reaches step 6', async () => {
  const dir = await dataDir()
  const { ws, seen } = workspace(dir, await editionArchive(deckJson({ edition: 'fr' })))
  await ws.receive()
  assert.deepEqual(await ws.unpack('en'), [])
  await ws.check()
  assert.deepEqual(await readdir(seen.dist ?? ''), ['fr'])
  await ws.dispose()
  // Unusable deck.edition, or unreadable deck.json: the URL's edition.
  for (const body of [JSON.stringify(deckJson({ edition: '../x' })), '{not json']) {
    const other = workspace(dir, await archive([{ name: 'deck.json', body }]))
    await other.ws.receive()
    assert.deepEqual(await other.ws.unpack('en'), [])
    await other.ws.check()
    assert.deepEqual(await readdir(other.seen.dist ?? ''), ['en'])
    await other.ws.dispose()
  }
})

void test('checker issues are shown without the workspace path, with their line, at most 100', async () => {
  const dir = await dataDir()
  const fake = fakeChecker((dist) => [
    { path: 'dist/en/deck.json', where: 'notes[0]', message: "missing key 'guid'", line: null },
    { path: 'dist/en/deck.json', where: '', message: `cannot read ${dist}/en/deck.json`, line: 3 },
    ...Array.from({ length: 120 }, (_, i) => ({
      path: 'x',
      where: `notes[${i}]`,
      message: 'bad',
      line: null,
    })),
  ])
  const ws = editionWorkspace({
    dataDir: dir,
    maxUploadBytes: 1024 * 1024,
    upload: upload(await editionArchive(deckJson())),
    checker: fake.checker,
  })
  await ws.receive()
  await ws.unpack('en')
  const issues = await ws.check()
  assert.deepEqual(issues[0], { where: 'notes[0]', message: "missing key 'guid'" })
  assert.deepEqual(issues[1], { where: 'deck.json', message: 'cannot read en/deck.json (line 3)' })
  assert.equal(issues.length, 101)
  assert.match(issues.at(-1)?.message ?? '', /and 22 more errors/)
  await ws.dispose()
})

void test('HUB_DATA_DIR is made absolute', () => {
  assert.equal(hubDataDir({ HUB_DATA_DIR: 'storage/hub' }), join(process.cwd(), 'storage/hub'))
  assert.throws(() => hubDataDir({}))
})

void test('a deck.json over the limit is refused before it is read', async () => {
  assert.equal(MAX_DECK_JSON_BYTES, 25_165_824)
  const dir = await dataDir()
  const body = JSON.stringify(deckJson())
  const ws = editionWorkspace({
    dataDir: dir,
    maxUploadBytes: 1024 * 1024,
    upload: upload(await editionArchive(deckJson())),
    checker: fakeChecker().checker,
    maxDeckJsonBytes: Buffer.byteLength(body) - 1,
  })
  await ws.receive()
  const issues = await ws.unpack('en')
  assert.equal(issues.length, 1)
  assert.equal(issues[0]?.where, 'deck.json')
  assert.match(present(issues[0]).message, /at most/)
  await ws.dispose()
  assert.deepEqual(await readdir(join(dir, 'tmp')), [])
})

void test('a body the client stops sending is an aborted upload, and is cleaned up', async () => {
  const dir = await dataDir()
  const body = new Readable({ read: () => undefined })
  body.on('error', () => undefined) // as the route does
  body.push(Buffer.alloc(1000, 1))
  setImmediate(() => body.destroy(Object.assign(new Error('aborted'), { code: 'ECONNRESET' })))
  const ws = editionWorkspace({
    dataDir: dir,
    maxUploadBytes: 1024 * 1024,
    upload: { body, declaredLength: null },
    checker: fakeChecker().checker,
  })
  await assert.rejects(ws.receive(), (error: unknown) => {
    assert.ok(error instanceof UploadAborted)
    assert.equal(error.code, 'ECONNRESET')
    return true
  })
  await ws.dispose()
  assert.deepEqual(await readdir(join(dir, 'tmp')), [])
})

function webBody() {
  const body = Readable.fromWeb(
    new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(1024))
      },
    }) as unknown as NodeReadableStream<Uint8Array>,
  )
  body.on('error', () => undefined) // as the route does
  return body
}

void test('a disk that fails while the body is written is a server error, not an abort', async () => {
  const dir = await dataDir()
  const ws = editionWorkspace({
    dataDir: dir,
    maxUploadBytes: 1024 * 1024,
    // A web body (as the route converts it), still sending when the disk fails: the pipeline
    // destroys it with the disk's error, so `body.errored` alone does not tell an abort.
    upload: { body: webBody(), declaredLength: null },
    checker: fakeChecker().checker,
    sink: () =>
      new Writable({
        write(_chunk, _encoding, done) {
          done(Object.assign(new Error('no space left on device'), { code: 'ENOSPC' }))
        },
      }),
  })
  await assert.rejects(ws.receive(), (error: unknown) => {
    assert.ok(!(error instanceof UploadAborted), 'not an abort')
    assert.equal(Reflect.get(Object(error), 'code'), 'ENOSPC')
    return true
  })
  await ws.dispose()
  assert.deepEqual(await readdir(join(dir, 'tmp')), [])
})

void test('deck.edition is scanned without parsing the document', () => {
  const doc = (deck: unknown, extra = '') =>
    `{"format":"engrami/1",${extra}"deck":${JSON.stringify(deck)},"notes":[[1,{"a":"}"}]]}`
  assert.equal(declaredEdition(doc({ id: 'x', edition: 'fr' })), 'fr')
  assert.equal(declaredEdition(JSON.stringify(deckJson({ edition: 'pt-BR' }), null, 2)), 'pt-BR')
  // Escapes are decoded; nested "edition" keys elsewhere are ignored.
  assert.equal(declaredEdition(doc({ edition: 'f\u00e9' })), 'f\u00e9')
  assert.equal(declaredEdition(doc({ x: { edition: 'no' }, edition: 'en' })), 'en')
  assert.equal(
    declaredEdition(`{"notes":{"deck":{"edition":"no"}},"deck":{"name":"n"}}`),
    undefined,
  )
  // The last key wins, as in JSON.parse.
  assert.equal(declaredEdition('{"deck":{"edition":"a","edition":"b"}}'), 'b')
  assert.equal(declaredEdition('{"deck":{"edition":"a"},"deck":{}}'), undefined)
  assert.equal(declaredEdition('{"deck":{"edition":"a","edition":3}}'), undefined)
  for (const text of ['', '[]', '{not json', '{"deck":', '{"deck":{"edition":"a', '{"deck":"x"}'])
    assert.equal(declaredEdition(text), undefined, text)
  // Linear on a pathological document.
  const start = performance.now()
  declaredEdition(`{"x":${'['.repeat(1_000_000)}`)
  declaredEdition(`{"x":"${'\\'.repeat(1_000_000)}`)
  assert.ok(performance.now() - start < 500)
})

void test('deck.json is parsed only after the checker accepted it', async () => {
  const dir = await dataDir()
  let checking = false
  const checker: EngramiChecker = {
    check: async () => {
      checking = true
      return []
    },
    compat: async () => [],
  }
  const ws = editionWorkspace({
    dataDir: dir,
    maxUploadBytes: 1024 * 1024,
    upload: upload(await editionArchive(deckJson({ edition: 'fr' }))),
    checker,
  })
  await ws.receive()
  assert.deepEqual(await ws.unpack('fr'), [])
  await assert.rejects(ws.deckJson(), /before a passed check/)
  assert.deepEqual(await ws.check(), [])
  assert.ok(checking)
  assert.equal(
    Reflect.get(Object(Reflect.get(Object(await ws.deckJson()), 'deck')), 'edition'),
    'fr',
  )
  await ws.dispose()
  // A refused check never leads to a parse.
  const refused = editionWorkspace({
    dataDir: dir,
    maxUploadBytes: 1024 * 1024,
    upload: upload(await editionArchive(deckJson())),
    checker: fakeChecker(() => [{ path: '', where: 'deck', message: 'bad', line: null }]).checker,
  })
  await refused.receive()
  await refused.unpack('en')
  assert.equal((await refused.check()).length, 1)
  await assert.rejects(refused.deckJson())
  await refused.dispose()
})

void test('a checker out of memory is a refusal of a too complex deck.json', async () => {
  const dir = await dataDir()
  const ws = editionWorkspace({
    dataDir: dir,
    maxUploadBytes: 1024 * 1024,
    upload: upload(await editionArchive(deckJson())),
    checker: {
      check: () => Promise.reject(new CheckerOutOfMemory('check')),
      compat: async () => [],
    },
  })
  await ws.receive()
  await ws.unpack('en')
  const issues = await ws.check()
  assert.equal(issues.length, 1)
  assert.equal(issues[0]?.where, 'deck.json')
  assert.match(present(issues[0]).message, /too complex/)
  await ws.dispose()
})

void test('the checker runs under an address-space limit, MemoryError has its own status', async () => {
  assert.equal(CHECKER_MAX_MEMORY_BYTES, 768 * 1024 * 1024)
  const dir = await dataDir()
  // A fake interpreter: records its arguments, answers with the status in STATUS.
  const python = join(dir, 'fake-python')
  const argsFile = join(dir, 'args')
  const fake = (status: number, stdout = '') =>
    writeFile(
      python,
      `#!/bin/sh\nfor a in "$@"; do printf '%s\\n--\\n' "$a"; done > '${argsFile}'\nprintf '%s' '${stdout}'\nexit ${status}\n`,
    ).then(() => chmod(python, 0o700))
  const checker = pythonChecker({ HUB_PYTHON: python, PATH: process.env['PATH'] }, 10_000, 1234)
  await fake(0, '{"ok":true,"issues":[]}')
  assert.deepEqual(await checker.check('/tmp/dist'), [])
  const args = (await readFile(argsFile, 'utf8')).split('\n--\n')
  assert.equal(args[0], '-P')
  assert.equal(args[1], '-c')
  assert.match(args[2] ?? '', /resource\.setrlimit\(resource\.RLIMIT_AS, \(1234, 1234\)\)/)
  assert.match(args[2] ?? '', /runpy\.run_module\('engrami', run_name='__main__', alter_sys=True\)/)
  assert.deepEqual(args.slice(3, 7), ['check', '--non-strict', '--json', '/tmp/dist'])
  await fake(3)
  await assert.rejects(checker.check('/tmp/dist'), CheckerOutOfMemory)
  await fake(137)
  await assert.rejects(checker.check('/tmp/dist'), (error: unknown) => {
    assert.ok(error instanceof CheckerError && !(error instanceof CheckerOutOfMemory))
    return true
  })
})

void test(
  'the real checker runs through the launcher',
  { skip: !process.env['HUB_PYTHON'] },
  async () => {
    const dir = await dataDir()
    const edition = join(dir, 'dist', 'en')
    await mkdir(join(edition, 'media'), { recursive: true })
    await writeFile(join(edition, 'deck.json'), JSON.stringify(deckJson()))
    await writeFile(join(edition, 'media', 'a.png'), MEDIA)
    const checker = pythonChecker({
      HUB_PYTHON: process.env['HUB_PYTHON'],
      PATH: process.env['PATH'],
      PYTHONPATH: join(process.cwd(), 'vendor/engrami'),
    })
    assert.deepEqual(await checker.check(join(dir, 'dist')), [])
  },
)

void test('an upload not received in time is too slow, and is cleaned up', async () => {
  assert.equal(UPLOAD_DEADLINE_MS, 120_000)
  const dir = await dataDir()
  // A body that trickles one byte every 20 ms and never ends.
  let timer: NodeJS.Timeout | undefined
  const body = new Readable({
    read() {
      timer = setTimeout(() => this.push(Buffer.alloc(1, 1)), 20)
    },
  })
  body.on('error', () => undefined) // as the route does
  const ws = editionWorkspace({
    dataDir: dir,
    maxUploadBytes: 1024 * 1024,
    upload: { body, declaredLength: null },
    checker: fakeChecker().checker,
    uploadDeadlineMs: 150,
  })
  const started = performance.now()
  assert.equal(await ws.receive(), 'too_slow')
  clearTimeout(timer)
  assert.ok(performance.now() - started < 2000)
  assert.ok(body.destroyed)
  await ws.dispose()
  assert.deepEqual(await readdir(join(dir, 'tmp')), [])
  // A body received within the deadline is unaffected.
  const fast = editionWorkspace({
    dataDir: dir,
    maxUploadBytes: 1024 * 1024,
    upload: upload(await editionArchive(deckJson())),
    checker: fakeChecker().checker,
    uploadDeadlineMs: 5_000,
  })
  assert.equal(await fast.receive(), 'ok')
  await fast.dispose()
})

void test(
  'the real checker accepts a single-emoji icon and refuses anything else (engrami 0.3.0)',
  { skip: !process.env['HUB_PYTHON'] },
  async () => {
    const checker = pythonChecker({
      HUB_PYTHON: process.env['HUB_PYTHON'],
      PATH: process.env['PATH'],
      PYTHONPATH: join(process.cwd(), 'vendor/engrami'),
    })
    const checked = async (icon: string) => {
      const dir = await dataDir()
      const edition = join(dir, 'dist', 'en')
      await mkdir(join(edition, 'media'), { recursive: true })
      const deck = deckJson()
      await writeFile(
        join(edition, 'deck.json'),
        JSON.stringify({ ...deck, deck: { ...deck.deck, icon } }),
      )
      await writeFile(join(edition, 'media', 'a.png'), MEDIA)
      return checker.check(join(dir, 'dist'))
    }
    assert.deepEqual(await checked('📚'), [])
    const issues = await checked('📚📚')
    assert.deepEqual(
      issues.map((issue) => issue.where),
      ['deck.icon'],
    )
  },
)

/** Stores `data` as a blob of `dir`, as an earlier publish or media upload did. */
async function storeBlob(dir: string, data: Buffer) {
  const source = join(dir, `source-${sha256(data)}`)
  await writeFile(source, data)
  await putBlob(dir, source)
  await rm(source)
}

/** A `held` that answers every sha256 in `holds`, and records each query and each `forget`. */
function holder(holds: string[]) {
  const queries: string[][] = []
  const forgotten: string[][] = []
  const held = async (sha256s: string[]) => {
    queries.push([...sha256s])
    return new Set(sha256s.filter((one) => holds.includes(one)))
  }
  const forget = async (sha256s: string[]) => {
    forgotten.push([...sha256s])
  }
  return { held, forget, queries, forgotten }
}

/** The unpacked edition directory of the only workspace of `dir`. */
async function editionDirOf(dir: string) {
  const [root] = await readdir(join(dir, 'tmp'))
  return join(dir, 'tmp', present(root), 'dist', 'en')
}

const OTHER = Buffer.from('another media file, held by the author')

void test(
  'a light edition: the held blob is hard-linked into media/, and the real checker passes',
  { skip: !process.env['HUB_PYTHON'] },
  async () => {
    const dir = await dataDir()
    await storeBlob(dir, MEDIA)
    const deck = deckJson()
    const ws = editionWorkspace({
      dataDir: dir,
      maxUploadBytes: 1024 * 1024,
      // deck.json only: media/a.png is held.
      upload: upload(await archive([{ name: 'deck.json', body: JSON.stringify(deck) }])),
      checker: pythonChecker({
        HUB_PYTHON: process.env['HUB_PYTHON'],
        PATH: process.env['PATH'],
        PYTHONPATH: join(process.cwd(), 'vendor/engrami'),
      }),
    })
    assert.equal(await ws.receive(), 'ok')
    assert.deepEqual(await ws.unpack('en'), [])
    const { held, forget, queries } = holder([sha256(MEDIA)])
    assert.deepEqual(await ws.materialize(held, forget), [])
    assert.deepEqual(queries, [[sha256(MEDIA)]])
    const linked = await stat(join(await editionDirOf(dir), 'media', 'a.png'))
    assert.equal(linked.ino, (await stat(blobPath(dir, sha256(MEDIA)))).ino, 'the same inode')
    assert.deepEqual(await ws.check(), [])
    const text = JSON.stringify(deck)
    const deckFile = { sha256: sha256(text), size: Buffer.byteLength(text) }
    assert.deepEqual(await ws.files(), {
      'deck.json': deckFile,
      'media/a.png': { sha256: sha256(MEDIA), size: MEDIA.length },
    })
    assert.deepEqual(await ws.received(), { 'deck.json': deckFile })
    await ws.keep()
    assert.equal(await readFile(blobPath(dir, deckFile.sha256), 'utf8'), text)
    await ws.dispose()
    // The blob outlives the workspace's link.
    assert.equal(await readFile(blobPath(dir, sha256(MEDIA)), 'utf8'), MEDIA.toString())
    assert.deepEqual(await readdir(join(dir, 'tmp')), [])
  },
)

void test('two file names with one sha256 are both linked, after one query of that sha256', async () => {
  const dir = await dataDir()
  await storeBlob(dir, MEDIA)
  await storeBlob(dir, OTHER)
  const entry = (filename: string, data: Buffer) => ({
    filename,
    sha256: sha256(data),
    size: data.length,
  })
  const deck = {
    ...deckJson(),
    media: [entry('a.png', MEDIA), entry('b.png', MEDIA), entry('in-archive.png', OTHER)],
  }
  const { ws } = workspace(
    dir,
    await archive([
      { name: 'deck.json', body: JSON.stringify(deck) },
      // In the archive: left alone, never asked about.
      { name: 'media/in-archive.png', body: OTHER },
    ]),
  )
  assert.equal(await ws.receive(), 'ok')
  assert.deepEqual(await ws.unpack('en'), [])
  const { held, forget, queries } = holder([sha256(MEDIA), sha256(OTHER)])
  assert.deepEqual(await ws.materialize(held, forget), [])
  assert.deepEqual(queries, [[sha256(MEDIA)]])
  const media = join(await editionDirOf(dir), 'media')
  const blob = (await stat(blobPath(dir, sha256(MEDIA)))).ino
  assert.equal((await stat(join(media, 'a.png'))).ino, blob)
  assert.equal((await stat(join(media, 'b.png'))).ino, blob)
  assert.notEqual((await stat(join(media, 'in-archive.png'))).ino, blob)
  assert.deepEqual(await ws.check(), [])
  assert.deepEqual(Object.keys(await ws.files()), [
    'deck.json',
    'media/a.png',
    'media/b.png',
    'media/in-archive.png',
  ])
  // What came in the archive: what keep() stores.
  assert.deepEqual(Object.keys(await ws.received()), ['deck.json', 'media/in-archive.png'])
  await ws.dispose()
})

void test('a light edition: a file not held is reported by name, nothing is linked', async () => {
  const dir = await dataDir()
  await storeBlob(dir, MEDIA)
  await storeBlob(dir, OTHER)
  const deck = {
    ...deckJson(),
    media: [
      { filename: 'a.png', sha256: sha256(MEDIA), size: MEDIA.length },
      { filename: 'missing.png', sha256: sha256(OTHER), size: OTHER.length },
    ],
  }
  const { ws } = workspace(dir, await archive([{ name: 'deck.json', body: JSON.stringify(deck) }]))
  assert.equal(await ws.receive(), 'ok')
  assert.deepEqual(await ws.unpack('en'), [])
  // The blob exists on disk, but this author does not hold it.
  const holds = holder([sha256(MEDIA)])
  const issues = await ws.materialize(holds.held, holds.forget)
  assert.deepEqual(
    issues.map((issue) => issue.where),
    ['media/missing.png'],
  )
  assert.match(present(issues[0]).message, /upload/i)
  assert.deepEqual(await readdir(join(await editionDirOf(dir), 'media')).catch(() => []), [])
  // Not held is not forgotten: there is no holding to drop.
  assert.deepEqual(holds.forgotten, [])
  await ws.dispose()
})

void test('a light edition: a held file whose blob is gone is reported, and forgotten', async () => {
  const dir = await dataDir()
  // Only MEDIA's blob is on disk; OTHER is held but its blob file is gone.
  await storeBlob(dir, MEDIA)
  const deck = {
    ...deckJson(),
    media: [
      { filename: 'a.png', sha256: sha256(MEDIA), size: MEDIA.length },
      { filename: 'lost.png', sha256: sha256(OTHER), size: OTHER.length },
      { filename: 'lost-too.png', sha256: sha256(OTHER), size: OTHER.length },
    ],
  }
  const { ws } = workspace(dir, await archive([{ name: 'deck.json', body: JSON.stringify(deck) }]))
  assert.equal(await ws.receive(), 'ok')
  assert.deepEqual(await ws.unpack('en'), [])
  const holds = holder([sha256(MEDIA), sha256(OTHER)])
  const issues = await ws.materialize(holds.held, holds.forget)
  assert.deepEqual(
    issues.map((issue) => issue.where),
    ['media/lost.png', 'media/lost-too.png'],
  )
  assert.match(present(issues[0]).message, /upload/i)
  // One call, each lost sha256 once.
  assert.deepEqual(holds.forgotten, [[sha256(OTHER)]])
  await ws.dispose()
})

void test('a media file name that leaves media/ is refused, nothing is created outside', async () => {
  for (const filename of ['../x', '..', 'a/b', 'a\\b', '']) {
    const dir = await dataDir()
    await storeBlob(dir, MEDIA)
    const deck = {
      ...deckJson(),
      media: [{ filename, sha256: sha256(MEDIA), size: MEDIA.length }],
    }
    const { ws } = workspace(
      dir,
      await archive([{ name: 'deck.json', body: JSON.stringify(deck) }]),
    )
    assert.equal(await ws.receive(), 'ok')
    assert.deepEqual(await ws.unpack('en'), [])
    const { held, forget, queries } = holder([sha256(MEDIA)])
    const issues = await ws.materialize(held, forget)
    assert.equal(issues.length, 1, filename)
    assert.ok(
      present(issues[0]).message.includes(JSON.stringify(filename)),
      present(issues[0]).message,
    )
    assert.deepEqual(queries, [], 'nothing asked, nothing linked')
    const edition = await editionDirOf(dir)
    assert.deepEqual((await readdir(edition)).sort(), ['deck.json'], filename)
    assert.deepEqual(await readdir(join(edition, '..')), ['en'], filename)
    await ws.dispose()
  }
})

void test('media[] the scan cannot read: nothing is linked, the checker reports it', async () => {
  const dir = await dataDir()
  const deck = { ...deckJson(), media: 'not a list' }
  const { ws } = workspace(dir, await archive([{ name: 'deck.json', body: JSON.stringify(deck) }]))
  assert.equal(await ws.receive(), 'ok')
  assert.deepEqual(await ws.unpack('en'), [])
  const { held, forget, queries } = holder([])
  assert.deepEqual(await ws.materialize(held, forget), [])
  assert.deepEqual(queries, [])
  await ws.dispose()
})

// A media chunk (POST /api/publish-media): files named by their sha256, verified before kept.

const blobsUnder = async (dir: string) =>
  (await readdir(join(dir, 'blobs'), { recursive: true }).catch(() => [] as string[])).filter(
    (name) => name.includes('/'),
  )

function chunk(dir: string, data: Buffer, options: { maxFileBytes?: number } = {}) {
  return mediaChunkWorkspace({
    dataDir: dir,
    maxUploadBytes: 1024 * 1024,
    upload: upload(data),
    ...options,
  })
}

void test('a media chunk is unpacked, verified, kept by content, then removed', async () => {
  const dir = await dataDir()
  const one = Buffer.from('first media file')
  const two = Buffer.from('second media file')
  const ws = chunk(
    dir,
    await archive([
      { name: sha256(two), body: two },
      { name: `./${sha256(one)}`, body: one },
    ]),
  )
  try {
    assert.equal(await ws.receive(), 'ok')
    assert.deepEqual(await ws.unpack(), [])
    assert.deepEqual(await ws.verify(), [])
    assert.deepEqual(
      await ws.files(),
      [
        { sha256: sha256(one), size: one.length },
        { sha256: sha256(two), size: two.length },
      ].sort((a, b) => (a.sha256 < b.sha256 ? -1 : 1)),
    )
    await ws.keep()
    assert.deepEqual(await readFile(blobPath(dir, sha256(one))), one)
    assert.deepEqual(await readFile(blobPath(dir, sha256(two))), two)
  } finally {
    await ws.dispose()
  }
  assert.deepEqual(await readdir(join(dir, 'tmp')), [])
})

void test('a chunk entry named by a sha256 that is not its content: refused, no blob at all', async () => {
  const dir = await dataDir()
  const real = Buffer.from('the bytes really sent')
  const claimed = sha256('other bytes')
  const ws = chunk(dir, await archive([{ name: claimed, body: real }]))
  try {
    assert.equal(await ws.receive(), 'ok')
    assert.deepEqual(await ws.unpack(), [])
    const issues = await ws.verify()
    assert.equal(issues.length, 1)
    assert.equal(issues[0]?.where, claimed)
    assert.match(present(issues[0]).message, new RegExp(sha256(real)))
    await assert.rejects(ws.files(), /before a passed verify/)
    await assert.rejects(ws.keep(), /before a passed verify/)
  } finally {
    await ws.dispose()
  }
  assert.deepEqual(await blobsUnder(dir), [])
})

void test('a chunk holds sha256-named files at its root only, each within the media limit', async () => {
  const dir = await dataDir()
  const body = Buffer.from('x')
  for (const members of [
    [{ name: 'a.png', body }],
    [{ name: sha256(body).toUpperCase(), body }],
    [{ name: `media/${sha256(body)}`, body }],
    [{ name: 'sub', type: 'directory' as const }],
    [{ name: '../escape', body }],
  ]) {
    const ws = chunk(dir, await archive(members))
    try {
      assert.equal(await ws.receive(), 'ok')
      const issues = await ws.unpack()
      assert.equal(issues.length, 1, JSON.stringify(members))
      assert.equal(issues[0]?.where, 'archive')
      assert.ok(!present(issues[0]).message.includes(dir), present(issues[0]).message)
    } finally {
      await ws.dispose()
    }
  }
  const big = Buffer.alloc(11, 1)
  const ws = chunk(dir, await archive([{ name: sha256(big), body: big }]), { maxFileBytes: 10 })
  try {
    assert.equal(await ws.receive(), 'ok')
    const issues = await ws.unpack()
    assert.equal(issues[0]?.where, sha256(big))
    assert.match(present(issues[0]).message, /larger than 10 bytes/)
  } finally {
    await ws.dispose()
  }
  assert.deepEqual(await blobsUnder(dir), [])
  assert.deepEqual(await readdir(join(dir, 'tmp')), [])
})

void test('a chunk body over the limit is too large, as an edition', async () => {
  const dir = await dataDir()
  const ws = mediaChunkWorkspace({
    dataDir: dir,
    maxUploadBytes: 10,
    upload: upload(Buffer.alloc(100)),
  })
  try {
    assert.equal(await ws.receive(), 'too_large')
  } finally {
    await ws.dispose()
  }
})

void test('a file over the per-file limit is refused while extracted, never written out whole', async () => {
  const root = await dataDir()
  const big = Buffer.alloc(64 * 1024, 7)
  const name = sha256(big)
  const extract = async (limits: { maxFileBytes?: number }) => {
    const dir = await mkdtemp(join(root, 'x-'))
    const tar = await archive([{ name, body: big }])
    try {
      await extractEdition(Readable.from([tar]), dir, { ...EDITION_LIMITS, ...limits })
      return { dir, error: null }
    } catch (error) {
      return { dir, error: error as ExtractError }
    }
  }
  // The header announces more than the limit: refused before anything is written.
  const early = await extract({ maxFileBytes: 1024 })
  assert.equal(present(early.error).code, 'too_large')
  assert.equal(present(early.error).path, name)
  assert.deepEqual(await readdir(early.dir), [])
  // Without maxFileBytes, an edition's extraction is unchanged.
  const edition = await extract({})
  assert.equal(edition.error, null)
  assert.equal((await stat(join(edition.dir, name))).size, big.length)
})
