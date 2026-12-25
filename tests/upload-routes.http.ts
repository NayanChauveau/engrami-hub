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

const limit = 1024 * 1024
// A body with its length: read whole by the route, counted.
const fine = await sent(new Uint8Array(100))
assert.equal(fine.status, 200, await fine.clone().text())
assert.deepEqual(await fine.json(), { bytes: 100 })

// A little over the limit, length said: the route reads and throws the rest away before its 413,
// so that a client still writing reads the answer instead of a broken pipe (drainBound).
const over = await sent(new Uint8Array(limit + 256 * 1024))
assert.equal(over.status, 413, 'le 413 est lu, pas un EPIPE')

// Over the limit, no length said (a stream): stopped as it runs over, the rest thrown away too.
const chunk = new Uint8Array(64 * 1024)
const chunks = new ReadableStream<Uint8Array>({
  start(controller) {
    for (let index = 0; index < 24; index++) controller.enqueue(chunk)
    controller.close()
  },
})
assert.equal((await sent(chunks)).status, 413, 'le 413 en flux est lu')

// Far past the bound (twice the limit): answered at once; the client may see the connection cut,
// never a route that reads on.
const far = await sent(new Uint8Array(3 * limit)).then(
  (response) => response.status,
  () => 'coupée',
)
assert.ok(far === 413 || far === 'coupée', String(far))

// A path under /api/envois/ that no route declares: 404, the proxy never saw it.
assert.equal(
  (await fetch(`${origin}/api/envois/aucune`, { method: 'POST', body: 'x' })).status,
  404,
)

console.log('Routes lues en flux sur le build de production : vérifiées.')
