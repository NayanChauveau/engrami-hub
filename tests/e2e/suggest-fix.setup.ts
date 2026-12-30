// Publishes the decks of tests/e2e/suggest-fix.spec.ts before the browser stage's server starts
// (tests/run.mjs): an author who can sign in by magic link (`SUGGEST_FIX_SEED.author.email`) with two
// approved decks, one the journey links to the fake GitHub and one it leaves unlinked. The first
// deck's first note has a guid with a `/`, to check the note preview takes it.
// Through the publish use case itself (checker, blobs, versions, note search), not HTTP.
import { Readable } from 'node:stream'
import { sql } from '@payloadcms/db-postgres'
import { getPayload } from 'payload'
import config from '../../src/payload.config'
import {
  approveDeck,
  chooseHandle,
  createDeck,
  regenerateToken,
  publishEdition,
} from '../../src/modules/decks/server'
import { catalogueArchive, catalogueDeck } from '../support/catalogue-seed'
import { SUGGEST_FIX_SEED } from '../support/suggest-fix-seed'
import { TEST_TAGS } from '../support/in-memory-tags'

if (!new URL(process.env['DATABASE_URL'] || '').pathname.endsWith('_test'))
  throw new Error('Une base isolée finissant par _test est requise.')
const payload = await getPayload({ config })

try {
  const { author, linked, unlinked } = SUGGEST_FIX_SEED
  const customer = await payload.create({
    collection: 'customers',
    data: { authUserId: 'seed-suggest-author', email: author.email },
    overrideAccess: true,
  })
  // The Better Auth user behind it, its address verified: the magic link signs in to this customer.
  await payload.db.drizzle.execute(sql`
    INSERT INTO "auth"."user" ("id", "name", "email", "emailVerified")
    VALUES (${customer.authUserId}, ${author.email}, ${author.email}, true)
    ON CONFLICT DO NOTHING`)
  await chooseHandle(payload, customer.id, author.handle)
  for (const one of [linked, unlinked]) {
    const made = await createDeck(payload, customer.id, one.deckId, TEST_TAGS)
    const deck = catalogueDeck({ id: one.deckId, edition: 'fr', version: 'v1', name: one.name })
    const body = await catalogueArchive({
      ...deck,
      notes: [
        {
          guid: one.guid,
          notetype: 'basic',
          deck: '',
          fields: { Front: one.front, Back: one.back },
          tags: [],
        },
        ...deck.notes,
      ],
    })
    const result = await publishEdition(payload, {
      token: await regenerateToken(payload, customer.id, one.deckId),
      edition: 'fr',
      archive: { body: Readable.from([body]), declaredLength: body.length },
    })
    if (result.httpStatus !== 200) throw new Error(JSON.stringify(result.body))
    await approveDeck(payload, made.deck.id)
  }
} finally {
  await payload.destroy()
}
