// `pnpm seed:catalogue`: fills the local development database with a realistic deck catalogue, to
// try the catalogue's search, filters, sorts and pagination by hand. Through the decks use cases
// themselves (handles, decks, the publish checker and blobs, review, follows, ratings, tag
// proposals), as tests/e2e/decks-catalogue.setup.ts does, with the same edition builder
// (tests/support/catalogue-seed.ts). Then back-dates the decks (approval and versions) and rebuilds
// the read model (catalogue_entries, tag_counts) from them.
//
// Idempotent: every account, deck, edition, follow, rating and proposal is found before it is made,
// so a second run changes nothing but the dates (set again to the same ages). Refuses any database
// other than a local `_dev` one (isLocalDevDatabase, the rule of `pnpm dev:setup`).
import { Readable } from 'node:stream'
import { sql } from '@payloadcms/db-postgres'
import { getPayload, type Payload } from 'payload'
import { isLocalDevDatabase } from '../../src/core/admin/totp'
import config from '../../src/payload.config'
import { catalogueMaintenance, tags } from '../../src/modules/decks/composition'
import {
  approveDeck,
  authorDeck,
  authorSpace,
  chooseHandle,
  createDeck,
  editionAddress,
  followEdition,
  hideDeck,
  publishEdition,
  regenerateToken,
  saveRating,
} from '../../src/modules/decks/server'
import { catalogueArchive, catalogueDeck } from './catalogue-seed'

if (!isLocalDevDatabase(process.env['DATABASE_URL'])) {
  console.error(
    'pnpm seed:catalogue refuse cette base : seule une base locale (localhost) dont le nom finit par _dev est acceptée. Rien n’a été écrit.',
  )
  process.exit(1)
}

/** One edition of a seeded deck; the editions of one deck share its author, id and tags. */
interface SeedEdition {
  author: string
  id: string
  edition: string
  language: string[]
  name: string
  description: string
  license: string
  notes: number
  /** The author's tags (1 to 5), on the deck's first edition. */
  tags?: string[]
  /** Readers following this edition; the first ones also rate it with `stars`. */
  followers?: number
  stars?: number[]
  /** Age of the deck's approval and of this edition's version, in days. */
  ageDays: number
  updatedDaysAgo?: number
}

const EDITIONS: SeedEdition[] = [
  {
    author: 'olivia',
    id: 'verbes-irreguliers',
    edition: 'fr',
    language: ['fr', 'en'],
    name: 'Verbes irréguliers anglais',
    description:
      'Les 150 verbes **irréguliers** les plus courants, avec prétérit et participe passé.',
    license: 'CC-BY-4.0',
    notes: 150,
    tags: ['Anglais', 'Langues', 'Grammaire'],
    followers: 12,
    stars: [5, 4, 5],
    ageDays: 120,
    updatedDaysAgo: 3,
  },
  {
    author: 'olivia',
    id: 'vocabulaire-b2',
    edition: 'fr',
    language: ['fr', 'en'],
    name: 'Vocabulaire anglais B2',
    description: 'Le vocabulaire du niveau **B2**, classé par thème.',
    license: 'CC-BY-SA-4.0',
    notes: 1200,
    tags: ['Anglais', 'Langues', 'Vocabulaire'],
    followers: 8,
    stars: [4, 4],
    ageDays: 90,
  },
  {
    author: 'olivia',
    id: 'tableau-periodique',
    edition: 'fr',
    language: ['fr'],
    name: 'Tableau périodique',
    description: 'Les **118** éléments : symbole, numéro, famille.',
    license: 'CC-BY-SA-4.0',
    notes: 118,
    tags: ['Chimie', 'Sciences', 'Concours'],
    followers: 7,
    stars: [5],
    ageDays: 12,
  },
  {
    author: 'kenji',
    id: 'kanji-jlpt-n5',
    edition: 'ja',
    language: ['ja', 'fr'],
    name: 'Kanji JLPT N5',
    description: 'Les 80 kanji du **JLPT N5**, lectures on et kun.',
    license: 'CC-BY-SA-4.0',
    notes: 80,
    tags: ['Japonais', 'Langues', 'Kanji'],
    followers: 20,
    stars: [5, 5, 4, 5],
    ageDays: 200,
    updatedDaysAgo: 30,
  },
  {
    author: 'kenji',
    id: 'kanji-jlpt-n1',
    edition: 'ja',
    language: ['ja', 'en'],
    name: 'Kanji JLPT N1',
    description: 'Tous les kanji du **JLPT N1**.',
    license: 'CC-BY-SA-4.0',
    notes: 3200,
    tags: ['Japonais', 'Langues', 'Kanji'],
    followers: 5,
    stars: [3],
    ageDays: 45,
  },
  {
    author: 'kenji',
    id: 'hiragana-katakana',
    edition: 'fr',
    language: ['ja', 'fr'],
    name: 'Hiragana et katakana',
    description: 'Les deux **syllabaires** japonais, avec l’ordre des traits.',
    license: 'CC0-1.0',
    notes: 142,
    tags: ['Japonais', 'Langues', 'Débutant'],
    followers: 18,
    stars: [5, 5, 5],
    ageDays: 300,
  },
  {
    author: 'lucia',
    id: 'espanol-basico',
    edition: 'es',
    language: ['es', 'fr'],
    name: 'Español básico',
    description: 'Les **500** mots les plus fréquents de l’espagnol.',
    license: 'CC0-1.0',
    notes: 520,
    tags: ['Espagnol', 'Langues', 'Vocabulaire'],
    followers: 3,
    ageDays: 60,
  },
  {
    author: 'lucia',
    id: 'subjuntivo',
    edition: 'es',
    language: ['es'],
    name: 'El subjuntivo',
    description: 'Conjugación y usos del **subjuntivo**.',
    license: 'CC-BY-4.0',
    notes: 90,
    tags: ['Espagnol', 'Grammaire'],
    followers: 1,
    stars: [4],
    ageDays: 8,
  },
  {
    author: 'hans',
    id: 'deutsch-artikel',
    edition: 'de',
    language: ['de', 'en'],
    name: 'Deutsche Artikel: der, die, das',
    description: 'Der richtige **Artikel** für 1 000 Substantive.',
    license: 'MIT',
    notes: 1000,
    tags: ['Allemand', 'Langues', 'Grammaire'],
    followers: 2,
    stars: [2, 3],
    ageDays: 150,
  },
  {
    author: 'hans',
    id: 'deutsch-verben',
    edition: 'de',
    language: ['de', 'fr'],
    name: 'Unregelmäßige Verben',
    description: 'Les verbes **forts** allemands et leurs formes.',
    license: 'CC-BY-4.0',
    notes: 180,
    tags: ['Allemand', 'Grammaire'],
    ageDays: 2,
  },
  {
    author: 'quentin',
    id: 'anatomie-membre-superieur',
    edition: 'fr',
    language: ['fr'],
    name: 'Anatomie : membre supérieur',
    description: 'Muscles, os, articulations et **innervation** du membre supérieur.',
    license: 'CC-BY-NC-4.0',
    notes: 640,
    tags: ['Médecine', 'Anatomie'],
    followers: 15,
    stars: [5, 5],
    ageDays: 75,
  },
  {
    author: 'quentin',
    id: 'pharmaco-ecn',
    edition: 'fr',
    language: ['fr'],
    name: 'Pharmacologie ECN',
    description: 'Les classes de **médicaments** au programme.',
    license: 'CC-BY-NC-SA-4.0',
    notes: 3500,
    tags: ['Médecine', 'Pharmacologie', 'Concours'],
    followers: 30,
    stars: [4, 5, 4],
    ageDays: 180,
    updatedDaysAgo: 1,
  },
  {
    author: 'quentin',
    id: 'pharmaco-ecn',
    edition: 'en',
    language: ['en'],
    name: 'Pharmacology for med school',
    description: 'Drug **classes** you need to know.',
    license: 'CC-BY-NC-SA-4.0',
    notes: 3500,
    followers: 4,
    ageDays: 180,
    updatedDaysAgo: 20,
  },
  {
    author: 'quentin',
    id: 'semiologie',
    edition: 'fr',
    language: ['fr'],
    name: 'Sémiologie médicale',
    description: 'Les **signes** cliniques, appareil par appareil.',
    license: 'CC-BY-NC-4.0',
    notes: 2100,
    tags: ['Médecine', 'Concours'],
    followers: 9,
    stars: [4, 3],
    ageDays: 25,
  },
  {
    author: 'gaia',
    id: 'capitales-du-monde',
    edition: 'fr',
    language: ['fr'],
    name: 'Capitales du monde',
    description: 'Les **197** capitales, avec carte.',
    license: 'CC0-1.0',
    notes: 197,
    tags: ['Géographie', 'Culture générale'],
    followers: 40,
    stars: [5, 4, 5, 5, 4],
    ageDays: 365,
  },
  {
    author: 'gaia',
    id: 'drapeaux',
    edition: 'en',
    language: ['en'],
    name: 'World flags',
    description: 'Every **flag** of the world.',
    license: 'CC0-1.0',
    notes: 250,
    tags: ['Géographie', 'Culture générale'],
    followers: 9,
    stars: [4],
    ageDays: 240,
  },
  {
    author: 'gaia',
    id: 'departements',
    edition: 'fr',
    language: ['fr'],
    name: 'Départements français',
    description: 'Numéros, préfectures et **régions** des 101 départements.',
    license: 'CC-BY-4.0',
    notes: 101,
    tags: ['Géographie'],
    followers: 6,
    stars: [5, 4],
    ageDays: 5,
  },
  {
    author: 'marc',
    id: 'dates-histoire-france',
    edition: 'fr',
    language: ['fr'],
    name: 'Dates clés de l’histoire de France',
    description: 'De **Clovis** à la Ve République.',
    license: 'CC-BY-4.0',
    notes: 300,
    tags: ['Histoire', 'Culture générale', 'Concours'],
    followers: 6,
    ageDays: 100,
  },
  {
    author: 'marc',
    id: 'rois-de-france',
    edition: 'fr',
    language: ['fr'],
    name: 'Rois de France',
    description: 'Tous les **rois**, dans l’ordre.',
    license: 'Tous droits réservés',
    notes: 70,
    tags: ['Histoire'],
    ageDays: 15,
  },
  {
    author: 'ada',
    id: 'python-stdlib',
    edition: 'en',
    language: ['en'],
    name: 'Python standard library',
    description: 'The **stdlib** modules worth knowing by heart.',
    license: 'MIT',
    notes: 450,
    tags: ['Programmation', 'Python'],
    followers: 11,
    stars: [5, 4],
    ageDays: 50,
    updatedDaysAgo: 4,
  },
  {
    author: 'ada',
    id: 'raccourcis-vim',
    edition: 'fr',
    language: ['fr'],
    name: 'Raccourcis Vim',
    description: 'Les **raccourcis** de Vim, du débutant à l’expert.',
    license: 'MIT',
    notes: 180,
    tags: ['Programmation', 'Outils'],
    followers: 4,
    stars: [3, 4],
    ageDays: 30,
  },
  {
    author: 'ada',
    id: 'sql-essentiel',
    edition: 'fr',
    language: ['fr', 'en'],
    name: 'SQL : l’essentiel',
    description: 'Requêtes, **jointures** et index, avec exemples.',
    license: 'Apache-2.0',
    notes: 260,
    tags: ['Programmation', 'Bases de données'],
    followers: 3,
    stars: [4],
    ageDays: 1,
  },
  {
    author: 'giulia',
    id: 'italiano-viaggio',
    edition: 'it',
    language: ['it', 'fr'],
    name: 'Italiano per il viaggio',
    description: 'Frasi utili in **viaggio**.',
    license: 'CC-BY-4.0',
    notes: 220,
    tags: ['Italien', 'Langues', 'Voyage'],
    followers: 1,
    ageDays: 70,
  },
  {
    author: 'giulia',
    id: 'arte-rinascimento',
    edition: 'it',
    language: ['it'],
    name: 'Arte del Rinascimento',
    description: 'Opere e **artisti** del Rinascimento italiano.',
    license: 'CC-BY-SA-4.0',
    notes: 330,
    tags: ['Art', 'Histoire', 'Italien'],
    followers: 2,
    stars: [5],
    ageDays: 20,
  },
  {
    author: 'noor',
    id: 'arabe-alphabet',
    edition: 'fr',
    language: ['ar', 'fr'],
    name: 'Alphabet arabe',
    description: 'Les **28** lettres et leurs formes selon la position.',
    license: 'CC0-1.0',
    notes: 112,
    tags: ['Arabe', 'Langues', 'Débutant'],
    followers: 5,
    stars: [5],
    ageDays: 40,
  },
]

/** Community tags, proposed by followers of an edition (from its first followers). */
const PROPOSALS: { deck: string; label: string; proposers: number; accepted?: boolean }[] = [
  // Accepted by the author: shown although one follower proposed it.
  { deck: 'gaia/capitales-du-monde', label: 'Cartes', proposers: 1, accepted: true },
  // Still waiting: one proposer, not accepted, not shown.
  { deck: 'lucia/espanol-basico', label: 'Débutant', proposers: 1 },
  // Shown by itself: three followers proposed it.
  { deck: 'quentin/pharmaco-ecn', label: 'Révisions', proposers: 3 },
]

/** Decks that must never show in the catalogue: awaiting review, and hidden after approval. */
const UNLISTED = {
  pending: {
    author: 'peggy',
    id: 'deck-confidentiel',
    name: 'Deck confidentiel',
    tags: ['Langues'],
  },
  hidden: { author: 'peggy', id: 'deck-masque', name: 'Deck masqué', tags: ['Culture générale'] },
}

const DAY = 86_400_000
const email = (label: string) => `seed-catalogue-${label}@example.test`
const payload = await getPayload({ config })

/**
 * The Better Auth user behind a seed customer (`auth.user`, id = the customer's `authUserId`), its
 * address already verified: a magic link sent to `seed-catalogue-<label>@example.test` (read in the
 * local mailbox, `ACCOUNTS_TEST_MAILBOX`) signs in to that very customer, its decks and its follows.
 * Left as it is when that address already has a user.
 */
async function signInIdentity(authUserId: string, address: string) {
  await payload.db.drizzle.execute(sql`
    INSERT INTO "auth"."user" ("id", "name", "email", "emailVerified")
    VALUES (${authUserId}, ${address}, ${address}, true)
    ON CONFLICT DO NOTHING`)
}

/** The seed's customer for `label`, with the handle `handle` if given (found, or made). */
async function customer(label: string, handle?: string): Promise<number> {
  const found = await payload.find({
    collection: 'customers',
    where: { email: { equals: email(label) } },
    limit: 1,
    overrideAccess: true,
  })
  const made =
    found.docs[0] ??
    (await payload.create({
      collection: 'customers',
      data: { authUserId: `seed-catalogue-${label}`, email: email(label) },
      overrideAccess: true,
    }))
  await signInIdentity(made.authUserId, email(label))
  const id = made.id
  if (handle && !(await authorSpace(payload, id)).author) await chooseHandle(payload, id, handle)
  return id
}

/** The author's deck `deckId` (found, or made with `tags`); its token is made when it publishes. */
async function deck(owner: number, deckId: string, labels: readonly string[]) {
  const existing = (await authorSpace(payload, owner)).decks.find((one) => one.deckId === deckId)
  const made = existing ?? (await createDeck(payload, owner, deckId, labels)).deck
  return { deck: made, token: null as string | null }
}

/** Publishes the edition once: skipped when the deck already received a version of it. */
async function publishOnce(
  owner: number,
  made: { deck: { deckId: string }; token: string | null },
  spec: {
    id: string
    edition: string
    language: string[]
    name: string
    description: string
    license: string
    notes: number
  },
): Promise<string | null> {
  const { editions } = await authorDeck(payload, owner, spec.id)
  if (editions.some((one) => one.code === spec.edition)) return made.token
  const token = made.token ?? (await regenerateToken(payload, owner, spec.id))
  const json = catalogueDeck({
    id: spec.id,
    edition: spec.edition,
    version: 'v1',
    name: spec.name,
    description: spec.description,
    language: spec.language,
    license: spec.license,
    extraNotes: Math.max(0, spec.notes - 2),
  })
  const body = await catalogueArchive(json)
  const result = await publishEdition(payload, {
    token,
    edition: spec.edition,
    archive: { body: Readable.from([body]), declaredLength: body.length },
  })
  if (result.httpStatus !== 200)
    throw new Error(`${spec.id}/${spec.edition} : ${JSON.stringify(result.body)}`)
  console.log(`publié ${spec.id} (${spec.edition})`)
  return token
}

/** Sets the deck's approval date and its edition's versions' dates, `days` ago. */
async function backdate(
  p: Payload,
  deckRecord: number,
  edition: string,
  approvedDays: number,
  updatedDays: number,
) {
  const now = Date.now()
  await p.update({
    collection: 'decks',
    id: deckRecord,
    data: { approvedAt: new Date(now - approvedDays * DAY).toISOString() },
    overrideAccess: true,
  })
  const editions = await p.find({
    collection: 'editions',
    where: { and: [{ deck: { equals: deckRecord } }, { code: { equals: edition } }] },
    limit: 1,
    overrideAccess: true,
  })
  const editionId = editions.docs[0]?.id
  if (editionId === undefined) return
  const versions = await p.find({
    collection: 'versions',
    where: { edition: { equals: editionId } },
    pagination: false,
    overrideAccess: true,
  })
  for (const version of versions.docs)
    await p.update({
      collection: 'versions',
      id: version.id,
      data: { receivedAt: new Date(now - updatedDays * DAY).toISOString() },
      overrideAccess: true,
    })
}

try {
  const owners = new Map<string, number>()
  const decks = new Map<string, { record: number; owner: number }>()
  for (const spec of EDITIONS) {
    const owner = owners.get(spec.author) ?? (await customer(`auteur-${spec.author}`, spec.author))
    owners.set(spec.author, owner)
    const key = `${spec.author}/${spec.id}`
    const first = EDITIONS.find((one) => `${one.author}/${one.id}` === key)
    const made = await deck(owner, spec.id, first?.tags ?? [])
    await publishOnce(owner, made, spec)
    decks.set(key, { record: made.deck.id, owner })
  }
  for (const [key, one] of decks) {
    const deckId = key.split('/')[1]
    const current = (await authorSpace(payload, one.owner)).decks.find((d) => d.deckId === deckId)
    if (current?.status === 'pending') await approveDeck(payload, one.record)
  }

  // Readers: followers of each edition, the first ones rating the deck (with a handle).
  let reader = 0
  for (const spec of EDITIONS) {
    const key = `${spec.author}/${spec.id}`
    const one = decks.get(key)
    if (!one) continue
    const address = editionAddress(payload.config.serverURL, spec.author, spec.id, spec.edition)
    const count = Math.max(spec.followers ?? 0, spec.stars?.length ?? 0)
    for (let i = 0; i < count; i++) {
      const stars = spec.stars?.[i]
      reader += 1
      const label = `lecteur-${spec.id}-${spec.edition}-${i}`
      const person = await customer(label, stars ? `lecteur-${reader}` : undefined)
      await followEdition(payload, person, address)
      if (stars) {
        const saved = await saveRating(payload, person, one.record, stars, 'Très utile, merci.')
        if (!saved.ok) throw new Error(`Avis refusé sur ${key} : ${saved.error}`)
      }
    }
  }

  // Community tags: proposals by followers, one accepted by its author.
  for (const proposal of PROPOSALS) {
    const [handle, deckId] = proposal.deck.split('/') as [string, string]
    const spec = EDITIONS.find((one) => one.author === handle && one.id === deckId)
    const one = decks.get(proposal.deck)
    if (!spec || !one) throw new Error(`Proposition sans deck : ${proposal.deck}`)
    for (let i = 0; i < proposal.proposers; i++) {
      const person = await customer(`lecteur-${spec.id}-${spec.edition}-${i}`)
      await tags(payload).propose(person, handle, deckId, proposal.label)
    }
    if (proposal.accepted) {
      const shown = await tags(payload).tagsOf(one.owner, deckId)
      if (!shown.some((tag) => tag.tag.label === proposal.label)) {
        const slug = (await tags(payload).proposalsOf(one.owner, deckId)).find(
          (p) => p.tag.label === proposal.label,
        )?.tag.slug
        if (!slug) throw new Error(`Proposition introuvable : ${proposal.label}`)
        await tags(payload).accept(one.owner, deckId, slug)
      }
    }
  }

  // The unlisted decks: one awaiting review, one hidden after approval.
  const peggy = await customer('auteur-peggy', 'peggy')
  for (const [state, spec] of Object.entries(UNLISTED)) {
    const made = await deck(peggy, spec.id, spec.tags)
    await publishOnce(peggy, made, {
      id: spec.id,
      edition: 'fr',
      language: ['fr'],
      name: spec.name,
      description: 'Ce deck ne doit jamais apparaître dans le catalogue.',
      license: 'CC-BY-4.0',
      notes: 10,
    })
    const current = (await authorSpace(payload, peggy)).decks.find((d) => d.deckId === spec.id)
    if (state === 'hidden' && current?.status === 'pending') {
      await approveDeck(payload, current.id)
      await hideDeck(payload, current.id, 'Seed : deck masqué, jamais affiché')
    }
  }

  // Ages, then the read model rebuilt from the decks and its counters.
  for (const spec of EDITIONS) {
    const one = decks.get(`${spec.author}/${spec.id}`)
    if (one)
      await backdate(
        payload,
        one.record,
        spec.edition,
        spec.ageDays,
        spec.updatedDaysAgo ?? spec.ageDays,
      )
  }
  const index = catalogueMaintenance(payload)
  await index.rebuildAll()
  await index.refreshCounters()
  console.log(
    `Catalogue local prêt : ${decks.size} decks approuvés (${EDITIONS.length} éditions), un deck en attente et un deck masqué.`,
  )
} finally {
  await payload.destroy()
}
