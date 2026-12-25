// The routes read as a stream, on the production build (next start): Next.js hands a route a
// request of its own there, which a unit test cannot stand in for (série 7 d'un site du kit,
// 25 December 2026: every upload answered 500). The kit's probe (src/core/http/upload-probe.ts),
// turned on for this stage only (KIT_UPLOAD_PROBE=1, tests/run.mjs).
import assert from 'node:assert/strict'
import { present } from './support/present'

const origin = present(process.env['TEST_ORIGIN'])
if (!['localhost', '127.0.0.1'].includes(new URL(origin).hostname))
  throw new Error('TEST_ORIGIN must be a local server')
const probe = `${origin}/api/envois/sonde-du-kit`

const sent = (body: BodyInit) =>
  fetch(probe, {
    method: 'POST',
    body,
    headers: { 'content-type': 'application/gzip' },
    duplex: 'half',
  } as RequestInit)

// A body with its length: read whole by the route, counted.
const fine = await sent('x'.repeat(100))
assert.equal(fine.status, 200, await fine.clone().text())
assert.deepEqual(await fine.json(), { bytes: 100 })

// Over the limit, length said: refused before anything is read.
assert.equal((await sent('x'.repeat(2000))).status, 413)

// Over the limit, no length said (a stream): stopped as it runs over.
const chunks = new ReadableStream<Uint8Array>({
  start(controller) {
    for (let index = 0; index < 8; index++) controller.enqueue(new Uint8Array(512))
    controller.close()
  },
})
assert.equal((await sent(chunks)).status, 413)

// A path under /api/envois/ that no route declares: 404, the proxy never saw it.
assert.equal(
  (await fetch(`${origin}/api/envois/aucune`, { method: 'POST', body: 'x' })).status,
  404,
)

console.log('Routes lues en flux sur le build de production : vérifiées.')
