/**
 * Manual check, not part of the suite: can the hub accept a 24 MiB deck.json?
 *
 *   node --import tsx tests/decks.deck-json-memory.check.ts build  <dir>
 *   node --import tsx tests/decks.deck-json-memory.check.ts checker <dir>/<shape>   (the pythonChecker, 768 MiB cap)
 *   node [--max-old-space-size=MiB] --import tsx tests/decks.deck-json-memory.check.ts parse <dir>/<shape>
 *
 * `<shape>` is `audio` (36 field keys, mostly empty, valid) or `costly` (`[[],[],…]` padding).
 * Wrap a run in `/usr/bin/time -l` (macOS) or `/usr/bin/time -v` (Linux) for the peak RSS, and run
 * two at once to mimic the 2 publish slots. `HUB_PYTHON` and `PYTHONPATH` (vendor/engrami) as in
 * the decks tests.
 */
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pythonChecker } from '../src/modules/decks/adapters/python/checker'

/** 24 MiB, the proposed limit (25 165 824 bytes). */
export const TARGET_BYTES = 25_165_824

const FIELD_COUNT = 36
const fields = Array.from({ length: FIELD_COUNT }, (_, i) => `Field${String(i)}`)

const header = {
  format: 'engrami/1',
  deck: {
    id: 'audio-deck',
    edition: 'en',
    name: 'Audio deck',
    language: ['en'],
    version: '2026-12-26-abc1234',
    description: 'A memory check.',
    license: 'CC-BY-4.0',
    homepage: 'https://example.test/audio-deck',
  },
  notetypes: [
    {
      id: 'basic',
      name: 'Engrami Basic',
      kind: 'standard',
      fields,
      templates: [{ name: 'Card 1', front: '{{Field0}}', back: '{{FrontSide}}<hr id="answer">' }],
      css: '.card { font-family: sans-serif; }',
    },
  ],
}

/** A valid deck.json in the large audio deck's shape, padded with notes up to `size` bytes (never over). */
export function audioDeckJson(size: number): string {
  const prefix = JSON.stringify({ ...header, media: [], notes: [] }).replace(
    '"notes":[]}',
    '"notes":[',
  )
  const parts: string[] = [prefix]
  let bytes = Buffer.byteLength(prefix) + 2 // closing "]}"
  for (let n = 0; ; n++) {
    const values = Object.fromEntries(fields.map((f, i) => [f, i < 3 ? `v${String(n)}-${f}` : '']))
    const note = JSON.stringify({
      guid: `g${String(n).padStart(9, '0')}`,
      notetype: 'basic',
      deck: '',
      fields: values,
      tags: [],
    })
    const next = note.length + 1
    if (bytes + next > size) break
    parts.push((n === 0 ? '' : ',') + note)
    bytes += next
  }
  return parts.join('') + ']}'
}

/** A valid top-level object whose last key is `[[],[],…]` up to `size` bytes: costly to parse. */
export function costlyDeckJson(size: number): string {
  const head = JSON.stringify({ ...header, media: [], notes: [] }).slice(0, -1) + ',"x":['
  const count = Math.floor((size - head.length - 1) / 3) // "[]," per element
  return head + '[],'.repeat(count - 1) + '[]]}'
}

const [mode, target] = process.argv.slice(2)
if (!mode || !target) throw new Error('usage: build|checker|parse <dir or dir/shape>')

if (mode === 'build') {
  for (const [shape, make] of [
    ['audio', audioDeckJson],
    ['costly', costlyDeckJson],
  ] as const) {
    const edition = join(target, shape, 'en')
    await mkdir(edition, { recursive: true })
    const body = make(TARGET_BYTES)
    await writeFile(join(edition, 'deck.json'), body)
    console.log(shape, Buffer.byteLength(body), 'bytes')
  }
} else if (mode === 'checker') {
  const started = Date.now()
  const checker = pythonChecker({
    HUB_PYTHON: process.env['HUB_PYTHON'],
    PYTHONPATH: process.env['PYTHONPATH'],
    PATH: process.env['PATH'],
  })
  try {
    const issues = await checker.check(target)
    console.log('checker answered', issues.length, 'issue(s)', issues.slice(0, 2))
  } catch (error) {
    console.log('checker refused:', error instanceof Error ? error.name : error)
  }
  console.log('checker ms', Date.now() - started)
} else if (mode === 'parse') {
  const file = join(target, 'en', 'deck.json')
  console.log('bytes', (await stat(file)).size)
  const parsed: unknown = JSON.parse(await readFile(file, 'utf8'))
  console.log(
    'parsed',
    typeof parsed,
    'heap MiB',
    Math.round(process.memoryUsage().heapUsed / 2 ** 20),
  )
}
