import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { sql } from '@payloadcms/db-postgres'
import { getPayload } from 'payload'
import config from '../src/payload.config'
import { closeAuth } from '../src/modules/accounts/server'
import { fakeGitHub } from '../src/modules/decks/adapters/github/fake'
import { payloadCardSuggestionsStore } from '../src/modules/decks/adapters/payload/card-suggestions-store'
import { payloadGithubLinksStore } from '../src/modules/decks/adapters/payload/github-links-store'
import { payloadSuggestionReportsStore } from '../src/modules/decks/adapters/payload/suggestion-reports-store'
import { payloadNoteSearchStore } from '../src/modules/decks/adapters/payload/note-search-store'
import { payloadPublishStore } from '../src/modules/decks/adapters/payload/publish-store'
import {
  CARD_SUGGESTION_LIMITS,
  cardSuggestionsUseCases,
  suggestionRetention,
} from '../src/modules/decks/application/card-suggestions'
import type { NewVersion } from '../src/modules/decks/application/publish'
import { noteIndexOf, notetypesOf } from '../src/modules/decks/domain/note-index'
import { suggestionModeration, suggestionReporting } from '../src/modules/decks/composition'
import { chooseHandle, createDeck, reportedSuggestions } from '../src/modules/decks/server'
import { TEST_TAGS } from './support/in-memory-tags'

// Card suggestions on the real database: a send through the real stores (the note, the link, the
// published deck), the limits counted on the stored rows across two use-case instances (a
// restart), the abuse report, dismissal and block, the purge by age, and an account deletion
// (its suggestions lose the account, its block rows go).
if (!new URL(process.env['DATABASE_URL'] || '').pathname.endsWith('_test'))
  throw new Error('Base isolée _test requise')
const payload = await getPayload({ config })
const db = payload.db.drizzle
const rows = async (query: ReturnType<typeof sql>) =>
  ((await db.execute(query)) as { rows: Record<string, unknown>[] }).rows
const u = randomUUID().slice(0, 6)
const failures: string[] = []
const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')
const DAY = 86_400_000

/** Runs one case; a failure is reported and the next case still runs (all listed at the end). */
async function check(name: string, work: () => Promise<void>) {
  try {
    await work()
    console.log(`  ✔ ${name}`)
  } catch (error) {
    failures.push(name)
    const message = error instanceof Error ? error.message.split('\n').slice(0, 8).join(' ') : ''
    console.log(`  ✖ ${name}: ${message || String(error)}`)
  }
}

const customer = (label: string) =>
  payload.create({
    collection: 'customers',
    data: {
      authUserId: randomUUID(),
      email: `${label}-${u}-${randomUUID().slice(0, 4)}@example.test`,
    },
  })

const deckJson = {
  notetypes: [
    {
      id: 'basic',
      name: 'Basic',
      kind: 'standard',
      fields: ['Front', 'Back'],
      templates: [{ name: 'Card 1', front: '{{Front}}', back: '{{Back}}' }],
      css: '',
    },
  ],
  notes: [
    {
      guid: 'n1',
      notetype: 'basic',
      fields: { Front: 'Capitale de la France', Back: 'Paris' },
      tags: [],
    },
  ],
}

/** A published deck of a fresh author, with one edition holding the note `n1`, linked to a repository. */
async function publishedDeck(deckId: string, status: 'approved' | 'hidden' = 'approved') {
  const owner = await customer(`cs-${deckId}`)
  const handle = `cs-${deckId}-${u}`
  await chooseHandle(payload, owner.id, handle)
  const { deck } = await createDeck(payload, owner.id, deckId, TEST_TAGS)
  const index = noteIndexOf(deckJson)
  const version: NewVersion = {
    deck: deck.id,
    edition: 'fr',
    version: '2026.12',
    summary: {
      name: 'Capitales',
      description: null,
      languages: ['fr'],
      license: null,
      homepage: null,
      notes: 1,
      size: 0,
      search: 'capitales',
    },
    preview: { notetypes: [], notes: [], media: [], language: 'fr' },
    notes: index,
    notetypes: notetypesOf(deckJson, index),
    files: { 'deck.json': { sha256: sha256(`${deckId}-${u}`), size: 10 } },
    deckJsonSha256: sha256(`${deckId}-${u}`),
    contentSha256: sha256(`content-${deckId}-${u}`),
    expectedLatest: null,
    received: [],
    linked: [],
  }
  assert.equal(await payloadPublishStore(payload).record(version), 'created')
  await db.execute(sql`UPDATE decks SET status = ${status} WHERE id = ${deck.id}`)
  await links().save({
    deck: deck.id,
    installation: 1,
    repositoryId: 2,
    owner: 'ada',
    name: deckId,
    ownerId: 1000,
    defaultBranch: 'main',
    private: false,
    linkedBy: owner.id,
    at: new Date(),
  })
  // A new link takes no suggestions until its author turns them on.
  await links().updateSettings(deck.id, { suggestions: true })
  return { id: deck.id, owner: owner.id, ref: { handle, deckId } }
}

const links = () =>
  payloadGithubLinksStore(payload, {
    token: () => randomBytes(32).toString('base64url'),
    hash: sha256,
  })

/** A use-case instance over the real stores: each call is a "restart" with the same database. */
function instance(github = fakeGitHub()) {
  let tokens = 0
  return {
    github,
    use: cardSuggestionsUseCases({
      store: payloadCardSuggestionsStore(payload),
      notes: payloadNoteSearchStore(payload),
      links: links(),
      github,
      allow: () => true,
      now: () => new Date(),
      token: () => `tok-${randomUUID()}-${++tokens}`,
      hash: sha256,
      log: () => undefined,
      notify: () => Promise.resolve(),
      origin: 'https://engrami.test',
      site: 'engrami.test',
    }),
  }
}

const input = (text: string) => ({
  edition: 'fr',
  guid: 'n1',
  field: 'Back',
  text,
  locale: 'fr' as const,
})
const suggestionsOf = (deck: number) =>
  rows(sql`SELECT * FROM card_suggestions WHERE deck_id = ${deck} ORDER BY id`)
/** A suggestion row `ago` milliseconds old, without going through GitHub. */
const backdated = (deck: number, customerId: number | null, ago: number) =>
  db.execute(
    sql`INSERT INTO card_suggestions (deck_id, edition, version, guid, field, customer_id, report_token_hash, created_at, updated_at)
      VALUES (${deck}, 'fr', '2026.12', 'n1', 'Back', ${customerId}, ${sha256(randomUUID())},
        ${new Date(Date.now() - ago).toISOString()}, now())`,
  )

try {
  await check(
    'C1: note, search and send through the real stores; only hashes are stored',
    async () => {
      const d = await publishedDeck('c-send')
      const learner = await customer('learner')
      const { use, github } = instance()
      const note = await use.note(d.ref, 'fr', 'n1')
      assert.equal(note?.notetype, 'Basic')
      assert.equal(note.deckName, 'Capitales')
      assert.deepEqual(
        note.fields.map((field) => field.name),
        ['Front', 'Back'],
      )
      assert.deepEqual(
        (await use.search(d.ref, 'fr', 'capitale')).map((hit) => hit.guid),
        ['n1'],
      )
      const sent = await use.send(learner.id, d.ref, input('Paris (75)'))
      assert.equal(sent.ok, true)
      assert.equal(github.issues.length, 1)
      const [row] = await suggestionsOf(d.id)
      assert.ok(row)
      assert.equal(Number(row['customer_id']), learner.id)
      assert.equal(row['guid'], 'n1')
      assert.equal(row['field'], 'Back')
      assert.equal(row['version'], '2026.12')
      assert.equal(Number(row['issue_number']), 1)
      const token = /\?t=([^)\s]+)\)/.exec(github.issues[0]?.issue.body ?? '')?.[1]
      assert.ok(token)
      assert.equal(row['report_token_hash'], sha256(token))
      assert.ok(!JSON.stringify(row).includes('Paris (75)'))
      assert.ok(
        github.issues[0]?.issue.body.includes(`/fr/suggestions/signaler/${String(row['id'])}?t=`),
      )
    },
  )

  await check(
    'C2: a deck not approved, a missing note and a failed GitHub leave nothing stored',
    async () => {
      const hidden = await publishedDeck('c-hidden', 'hidden')
      const open = await publishedDeck('c-open')
      const learner = await customer('learner')
      const { use, github } = instance()
      assert.deepEqual(await use.send(learner.id, hidden.ref, input('x')), {
        ok: false,
        error: 'not_found',
      })
      assert.equal(await use.note(hidden.ref, 'fr', 'n1'), null)
      assert.deepEqual(await use.send(learner.id, open.ref, { ...input('x'), guid: 'gone' }), {
        ok: false,
        error: 'note_changed',
      })
      github.set({ createIssue: { ok: false, error: 'unavailable' } })
      assert.deepEqual(await use.send(learner.id, open.ref, input('Paris 2')), {
        ok: false,
        error: 'unavailable',
      })
      github.set({ createIssue: { ok: false, error: 'gone' } })
      assert.deepEqual(await use.send(learner.id, open.ref, input('Paris 2')), {
        ok: false,
        error: 'not_linked',
      })
      assert.equal((await links().forDeck(open.id))?.broken, 'uninstalled')
      assert.equal((await suggestionsOf(open.id)).length, 0)
      assert.equal((await suggestionsOf(hidden.id)).length, 0)
    },
  )

  await check('C3: the limits hold across instances (a restart): hour, day and deck', async () => {
    const d = await publishedDeck('c-limits')
    const learner = await customer('learner')
    // Five sent by one instance, the sixth refused by a fresh one.
    const first = instance()
    for (let i = 0; i < CARD_SUGGESTION_LIMITS.perHour; i++)
      assert.equal((await first.use.send(learner.id, d.ref, input(`Paris ${i}`))).ok, true)
    const second = instance()
    assert.deepEqual(await second.use.send(learner.id, d.ref, input('Paris 6')), {
      ok: false,
      error: 'rate_limited',
    })
    assert.equal(second.github.issues.length, 0)
    assert.equal((await suggestionsOf(d.id)).length, 5, 'the refused one left no row')

    // The day: 20 rows from 2 to 3 hours ago (none in the last hour) block the 21st.
    const daily = await publishedDeck('c-day')
    const heavy = await customer('heavy')
    for (let i = 0; i < CARD_SUGGESTION_LIMITS.perDay; i++)
      await backdated(daily.id, heavy.id, 2 * 3_600_000 + i * 1000)
    const dayResult = await instance().use.send(heavy.id, daily.ref, input('Paris x'))
    assert.deepEqual(dayResult, { ok: false, error: 'rate_limited' })
    // A row older than a day does not count.
    await db.execute(
      sql`UPDATE card_suggestions SET created_at = ${new Date(Date.now() - 2 * DAY).toISOString()}
        WHERE id = (SELECT min(id) FROM card_suggestions WHERE deck_id = ${daily.id})`,
    )
    assert.equal((await instance().use.send(heavy.id, daily.ref, input('Paris x'))).ok, true)

    // The deck: 30 rows from other accounts in the day.
    const busy = await publishedDeck('c-deck')
    const other = await customer('other')
    for (let i = 0; i < CARD_SUGGESTION_LIMITS.perDeckPerDay; i++)
      await backdated(busy.id, null, 3_600_000 * 2 + i * 1000)
    assert.deepEqual(await instance().use.send(other.id, busy.ref, input('Paris y')), {
      ok: false,
      error: 'rate_limited',
    })
  })

  await check(
    'C4: report, dismiss and block settle the right rows; one block per account',
    async () => {
      const d = await publishedDeck('c-abuse')
      const bad = await customer('bad')
      const good = await customer('good')
      const { use, github } = instance()
      await use.send(bad.id, d.ref, input('Paris 1'))
      await use.send(bad.id, d.ref, input('Paris 2'))
      await use.send(good.id, d.ref, input('Paris 3'))
      const ids = (await suggestionsOf(d.id)).map((row) => Number(row['id']))
      const tokenOf = (index: number) =>
        /\?t=([^)\s]+)\)/.exec(github.issues[index]?.issue.body ?? '')?.[1] ?? ''
      assert.deepEqual(await use.report(ids[0] ?? 0, 'wrong', 'x'), {
        ok: false,
        error: 'not_found',
      })
      assert.deepEqual(await use.report(ids[0] ?? 0, tokenOf(0), ' Insulte '), { ok: true })
      assert.deepEqual(await use.report(ids[0] ?? 0, tokenOf(0), 'Autre'), { ok: true })
      const [reported] = await suggestionsOf(d.id)
      assert.ok(reported)
      assert.equal(reported['report_note'], 'Insulte')
      assert.ok(reported['reported_at'])
      await use.report(ids[1] ?? 0, tokenOf(1), '')
      await use.report(ids[2] ?? 0, tokenOf(2), '')
      assert.equal(await use.dismiss(ids[2] ?? 0), true)
      assert.equal(await use.dismiss(ids[2] ?? 0), false)
      assert.deepEqual(await use.block(bad.id, 'abus'), { ok: true })
      assert.deepEqual(await use.block(bad.id, 'abus encore'), { ok: true })
      const settled = await suggestionsOf(d.id)
      assert.deepEqual(
        settled.map((row) => row['outcome']),
        ['blocked', 'blocked', 'dismissed'],
      )
      const blocks = await rows(sql`SELECT * FROM suggestion_blocks WHERE customer_id = ${bad.id}`)
      assert.equal(blocks.length, 1, 'one block row per account')
      assert.equal(blocks[0]?.['reason'], 'abus', 'the first reason stays')
      assert.deepEqual(await instance().use.send(bad.id, d.ref, input('Paris 4')), {
        ok: false,
        error: 'blocked',
      })
      assert.equal((await instance().use.send(good.id, d.ref, input('Paris 5'))).ok, true)
      await assert.rejects(
        db.execute(
          sql`INSERT INTO suggestion_blocks (customer_id, reason, at) VALUES (${bad.id}, 'x', now())`,
        ),
      )
    },
  )

  await check(
    'C5: the purge erases the customer after 90 days and the rows after a year',
    async () => {
      const d = await publishedDeck('c-purge')
      const person = await customer('purged')
      await backdated(d.id, person.id, 10 * DAY)
      await backdated(d.id, person.id, 100 * DAY)
      await backdated(d.id, person.id, 400 * DAY)
      const done = await payloadCardSuggestionsStore(payload).purge(suggestionRetention(new Date()))
      assert.ok(done.customers >= 2 && done.rows >= 1)
      const left = await suggestionsOf(d.id)
      assert.equal(left.length, 2)
      assert.deepEqual(
        left.map((row) => (row['customer_id'] === null ? null : Number(row['customer_id']))),
        [person.id, null],
      )
    },
  )

  await check(
    'C6: deleting an account keeps its suggestions without it and deletes its blocks',
    async () => {
      const d = await publishedDeck('c-delete')
      const leaver = await customer('leaver')
      const { use } = instance()
      await use.send(leaver.id, d.ref, input('Paris 1'))
      await use.block(leaver.id, 'abus')
      assert.equal((await suggestionsOf(d.id)).length, 1)
      await payload.delete({ collection: 'customers', id: leaver.id, overrideAccess: true })
      const left = await suggestionsOf(d.id)
      assert.equal(left.length, 1)
      assert.equal(left[0]?.['customer_id'], null)
      assert.equal(
        (await rows(sql`SELECT 1 FROM suggestion_blocks WHERE customer_id = ${leaver.id}`)).length,
        0,
      )
    },
  )

  await check('C7: a deck deleted takes its suggestions with it', async () => {
    const d = await publishedDeck('c-cascade')
    const learner = await customer('learner')
    await instance().use.send(learner.id, d.ref, input('Paris 1'))
    // The deck's editions and versions reference it (and each other): they go first.
    await db.execute(
      sql`DELETE FROM versions WHERE edition_id IN (SELECT id FROM editions WHERE deck_id = ${d.id})`,
    )
    await db.execute(sql`DELETE FROM editions WHERE deck_id = ${d.id}`)
    await db.execute(sql`DELETE FROM decks WHERE id = ${d.id}`)
    assert.equal((await suggestionsOf(d.id)).length, 0)
  })

  await check(
    'C8: the report page reads the suggestion by token only; reports are rate-limited per visitor',
    async () => {
      const d = await publishedDeck('c-report')
      const learner = await customer('learner')
      const { use, github } = instance()
      await use.send(learner.id, d.ref, input('Paris 1'))
      const [row] = await suggestionsOf(d.id)
      const id = Number(row?.['id'])
      const token = /\?t=([^)\s]+)\)/.exec(github.issues[0]?.issue.body ?? '')?.[1] ?? ''
      const reporting = suggestionReporting(payload)
      assert.equal(await reporting.view(id, 'wrong'), null)
      assert.equal(await reporting.view(id + 100_000, token), null, 'an unknown id looks the same')
      assert.deepEqual(await reporting.view(id, token), {
        deckName: 'Capitales',
        field: 'Back',
        issueUrl: 'https://github.com/ada/c-report/issues/1',
      })
      const key = `visitor-${u}-a`
      assert.deepEqual(await reporting.report(key, id, 'wrong', 'x'), {
        ok: false,
        error: 'not_found',
      })
      assert.deepEqual(await reporting.report(key, id, token, 'Insulte'), { ok: true })
      assert.deepEqual(await reporting.report(key, id, token, 'Autre'), { ok: true })
      const [reported] = await suggestionsOf(d.id)
      assert.equal(reported?.['report_note'], 'Insulte', 'a second report keeps the first note')
      assert.deepEqual(await reporting.report(key, id, token, 'x'.repeat(1001)), {
        ok: false,
        error: 'too_long',
      })
      assert.deepEqual(await reporting.report(key, id, token, ''), { ok: true })
      assert.deepEqual(await reporting.report(key, id, token, ''), {
        ok: false,
        error: 'rate_limited',
      })
      // Another visitor address is not held back.
      assert.deepEqual(await reporting.report(`visitor-${u}-b`, id, token, ''), { ok: true })
    },
  )

  await check(
    'C9: the queue (oldest first, with the account’s count), dismiss and block by suggestion id',
    async () => {
      const d = await publishedDeck('c-queue')
      const bad = await customer('bad')
      const good = await customer('good')
      const { use, github } = instance()
      await use.send(bad.id, d.ref, input('Paris 1'))
      await use.send(good.id, d.ref, input('Paris 2'))
      await use.send(bad.id, d.ref, input('Paris 3'))
      const ids = (await suggestionsOf(d.id)).map((row) => Number(row['id']))
      const tokenOf = (index: number) =>
        /\?t=([^)\s]+)\)/.exec(github.issues[index]?.issue.body ?? '')?.[1] ?? ''
      // Reported out of order: the queue follows the report dates.
      await use.report(ids[2] ?? 0, tokenOf(2), 'Troisième')
      await new Promise((resolve) => setTimeout(resolve, 20))
      await use.report(ids[0] ?? 0, tokenOf(0), 'Première')
      await use.report(ids[1] ?? 0, tokenOf(1), '')
      const mine = (await reportedSuggestions(payload)).filter((r) => r.deck === d.id)
      assert.deepEqual(
        mine.map((r) => r.id),
        [ids[2], ids[0], ids[1]],
      )
      const [first, , last] = mine
      assert.ok(first && last)
      assert.equal(first.count, 2)
      assert.equal(last.count, 1)
      assert.equal(first.note, 'Troisième')
      assert.equal(first.deckName, 'Capitales')
      assert.deepEqual(first.path, d.ref)
      assert.equal(first.customer, bad.id)

      const moderation = suggestionModeration(payload)
      assert.deepEqual(await moderation.dismiss(ids[1] ?? 0), { ok: true })
      assert.deepEqual(await moderation.dismiss(ids[1] ?? 0), { ok: false, error: 'not_found' })
      assert.deepEqual(await moderation.block(ids[0] ?? 0, '  '), {
        ok: false,
        error: 'reason_required',
      })
      assert.deepEqual(await moderation.block(ids[0] ?? 0, 'x'.repeat(1001)), {
        ok: false,
        error: 'too_long',
      })
      assert.deepEqual(await moderation.block(ids[0] ?? 0, 'Insultes'), { ok: true })
      assert.deepEqual(await moderation.block(ids[0] ?? 0, 'Insultes'), {
        ok: false,
        error: 'not_found',
      })
      assert.equal(
        (await reportedSuggestions(payload)).filter((r) => r.deck === d.id).length,
        0,
        'the account’s other open report settled with the block',
      )
      assert.deepEqual(
        (await suggestionsOf(d.id)).map((row) => row['outcome']),
        ['blocked', 'dismissed', 'blocked'],
      )
      assert.deepEqual(await instance().use.send(bad.id, d.ref, input('Paris 4')), {
        ok: false,
        error: 'blocked',
      })
    },
  )

  await check(
    'C10: a report whose account is erased cannot be blocked, only dismissed',
    async () => {
      const d = await publishedDeck('c-erased')
      const leaver = await customer('erased')
      const { use, github } = instance()
      await use.send(leaver.id, d.ref, input('Paris 1'))
      const [row] = await suggestionsOf(d.id)
      const id = Number(row?.['id'])
      await use.report(
        id,
        /\?t=([^)\s]+)\)/.exec(github.issues[0]?.issue.body ?? '')?.[1] ?? '',
        '',
      )
      await db.execute(sql`UPDATE card_suggestions SET customer_id = NULL WHERE id = ${id}`)
      const moderation = suggestionModeration(payload)
      assert.deepEqual(await moderation.block(id, 'abus'), { ok: false, error: 'no_account' })
      const facts = await payloadSuggestionReportsStore(payload).one(id)
      assert.ok(facts)
      assert.equal(facts.count, 0)
      assert.equal(facts.customer, null)
      assert.deepEqual(await moderation.dismiss(id), { ok: true })
      assert.equal(await payloadSuggestionReportsStore(payload).openOne(id), null)
    },
  )

  if (failures.length > 0)
    throw new Error(
      `Suggestions de correction : ${failures.length} échec(s) : ${failures.join(' | ')}`,
    )
  console.log('Card suggestions: send, limits, abuse, purge, account deletion passed.')
} finally {
  await closeAuth()
  await payload.destroy()
}
