// Publishes the decks of tests/e2e/decks-catalogue.spec.ts before the browser stage's server starts
// (tests/run.mjs): an approved deck with a French and an English edition (and three reviews, one
// hidden), an approved deck with very long texts (followed by two readers), and a pending deck.
// Through the publish use case itself (checker, blobs, versions), not HTTP.
import { randomBytes, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { getPayload } from 'payload'
import config from '../../src/payload.config'
import {
  approveDeck,
  chooseHandle,
  createDeck,
  editionAddress,
  followEdition,
  publishEdition,
  saveRating,
} from '../../src/modules/decks/server'
import { ratings } from '../../src/modules/decks/composition'
import { CATALOGUE_SEED, catalogueArchive, catalogueDeck } from '../support/catalogue-seed'
import { TEST_TAGS } from '../support/in-memory-tags'

if (!new URL(process.env['DATABASE_URL'] || '').pathname.endsWith('_test'))
  throw new Error('Une base isolée finissant par _test est requise.')
const payload = await getPayload({ config })

async function author(handle: string, deckId: string) {
  const customer = await payload.create({
    collection: 'customers',
    data: {
      authUserId: randomUUID(),
      email: `${handle}-${randomBytes(3).toString('hex')}@example.test`,
    },
    overrideAccess: true,
  })
  await chooseHandle(payload, customer.id, handle)
  return createDeck(payload, customer.id, deckId, TEST_TAGS)
}

async function publish(token: string, deck: ReturnType<typeof catalogueDeck>) {
  const body = await catalogueArchive(deck)
  const result = await publishEdition(payload, {
    token,
    edition: deck.deck.edition,
    archive: { body: Readable.from([body]), declaredLength: body.length },
  })
  if (result.httpStatus !== 200) throw new Error(JSON.stringify(result.body))
}

/** A reader who follows the approved deck's French edition, chooses a handle and rates it. */
async function reader(
  deck: { handle: string; deckId: string },
  who: { handle: string; stars: number; body: string },
  subject: number,
) {
  const customer = await payload.create({
    collection: 'customers',
    data: {
      authUserId: randomUUID(),
      email: `${who.handle}-${randomBytes(3).toString('hex')}@example.test`,
    },
    overrideAccess: true,
  })
  await chooseHandle(payload, customer.id, who.handle)
  await followEdition(
    payload,
    customer.id,
    editionAddress(payload.config.serverURL, deck.handle, deck.deckId, 'fr'),
  )
  const result = await saveRating(payload, customer.id, subject, who.stars, who.body)
  if (!result.ok) throw new Error(`Avis refusé : ${result.error}`)
  return customer
}

/** A reader who only follows the deck's French edition: no handle, no rating. */
async function follower(deck: { handle: string; deckId: string }, label: string) {
  const customer = await payload.create({
    collection: 'customers',
    data: {
      authUserId: randomUUID(),
      email: `${label}-${randomBytes(3).toString('hex')}@example.test`,
    },
    overrideAccess: true,
  })
  await followEdition(
    payload,
    customer.id,
    editionAddress(payload.config.serverURL, deck.handle, deck.deckId, 'fr'),
  )
}

try {
  const { approved, pending, long, ratings: reviews } = CATALOGUE_SEED
  const olivia = await author(approved.handle, approved.deckId)
  await publish(olivia.token, catalogueDeck({ id: approved.deckId, edition: 'fr', version: 'v1' }))
  await publish(olivia.token, catalogueDeck({ id: approved.deckId, edition: 'en', version: 'v1' }))
  await approveDeck(payload, olivia.deck.id)
  await reader(approved, reviews.noe, olivia.deck.id)
  await reader(approved, reviews.ines, olivia.deck.id)
  const zoe = await reader(approved, reviews.zoe, olivia.deck.id)
  const hidden = await payload.find({
    collection: 'ratings',
    where: { person: { equals: zoe.id } },
    overrideAccess: true,
  })
  const zoeRating = hidden.docs[0]
  if (!zoeRating) throw new Error('Avis de zoe-avis introuvable')
  await ratings(payload).hide(zoeRating.id, 'Test')
  const quentin = await author(long.handle, long.deckId)
  await publish(
    quentin.token,
    catalogueDeck({
      id: long.deckId,
      edition: 'fr',
      version: 'v1',
      name: long.name,
      description: long.description,
    }),
  )
  await approveDeck(payload, quentin.deck.id)
  await follower(long, 'suiveur-un')
  await follower(long, 'suiveur-deux')
  const peggy = await author(pending.handle, pending.deckId)
  await publish(
    peggy.token,
    catalogueDeck({ id: pending.deckId, edition: 'fr', version: 'v1', name: pending.name }),
  )
} finally {
  await payload.destroy()
}
