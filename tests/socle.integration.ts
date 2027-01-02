import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { access, rm } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { createLocalReq, getPayload, registerFirstUserOperation } from 'payload'
import config from '../src/payload.config'
import { resetAdminPassword } from '../src/core/admin/reset-admin-password'
import { mediaDirectory } from '../src/core/media/directory'
import { regenerateMediaSizes } from '../src/core/media/regenerate'
import {
  unreadyOpening,
  type SiteSettingsExtension,
} from '../src/core/payload/globals/SiteSettings'
import { site as siteConfig } from '../src/core/site'
import { reviveUnregisteredJobs } from '../src/core/payload/known-jobs'
import { sql } from '@payloadcms/db-postgres'

const url = new URL(process.env['DATABASE_URL'] || '')
if (!url.pathname.endsWith('_test'))
  throw new Error('Utiliser une BDD isolée dont le nom finit par _test.')
const payload = await getPayload({ config })
try {
  assert.equal(
    (await payload.count({ collection: 'users' })).totalDocs,
    0,
    'Le seed ne crée pas de compte',
  )
  const credentials = [1, 2].map((n) => ({
    email: `admin${n}@example.test`,
    name: `Test ${n}`,
    role: 'admin' as const,
    password: randomBytes(24).toString('hex'),
  }))
  assert.ok(credentials[0])
  assert.ok(credentials[1])
  await assert.rejects(
    payload.create({ collection: 'users', overrideAccess: false, data: credentials[0] }),
  )
  await assert.rejects(
    registerFirstUserOperation({
      collection: payload.collections.users,
      data: { ...credentials[0], password: 'short' },
      req: await createLocalReq({}, payload),
    }),
  )
  const first = await registerFirstUserOperation({
    collection: payload.collections.users,
    data: credentials[0],
    req: await createLocalReq({}, payload),
  })
  assert.ok(first.token, 'Le formulaire du premier compte connecte automatiquement')
  assert.ok(first.user)
  await assert.rejects(
    registerFirstUserOperation({
      collection: payload.collections.users,
      data: credentials[1],
      req: await createLocalReq({}, payload),
    }),
  )
  // Same trusted Local API used by admin:create; remains available after first registration.
  const admins = [first.user, await payload.create({ collection: 'users', data: credentials[1] })]
  for (const { email, password } of credentials) {
    assert.ok((await payload.login({ collection: 'users', data: { email, password } })).token)
  }
  await assert.rejects(
    payload.create({ collection: 'users', data: credentials[0] }),
    /unique|déjà|already|email/i,
  )
  await assert.rejects(payload.find({ collection: 'users', overrideAccess: false }))
  await assert.rejects(
    payload.updateGlobal({
      slug: 'site-content',
      overrideAccess: false,
      data: { title: 'Interdit' },
    }),
  )
  await assert.rejects(
    payload.create({ collection: 'media', overrideAccess: false, data: { alt: 'Interdit' } }),
  )
  const admin = { ...admins[0], collection: 'users' as const }
  await payload.updateGlobal({
    slug: 'site-content',
    user: admin,
    overrideAccess: false,
    locale: 'fr',
    data: { title: 'Titre modifié en français' },
  })
  await payload.updateGlobal({
    slug: 'site-content',
    user: admin,
    overrideAccess: false,
    locale: 'en',
    data: { title: 'Edited English title' },
  })
  assert.equal(
    (await payload.findGlobal({ slug: 'site-content', locale: 'fr', overrideAccess: false })).title,
    'Titre modifié en français',
  )
  assert.equal(
    (await payload.findGlobal({ slug: 'site-content', locale: 'en', overrideAccess: false })).title,
    'Edited English title',
  )
  await assert.rejects(
    payload.updateGlobal({
      slug: 'site-settings',
      user: admin,
      overrideAccess: false,
      data: { priceMention: 'x'.repeat(201) },
    }),
  )
  const data = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#ffffff' } })
    .png()
    .toBuffer()
  const image = await payload.create({
    collection: 'media',
    user: admin,
    overrideAccess: false,
    data: { alt: 'Image de test' },
    file: { data, mimetype: 'image/png', name: 'integration.png', size: data.length },
  })
  assert.ok(image.filename)
  await access(mediaDirectory(image.filename))
  // A large upload: original capped at 2400 px, three WebP sizes beside it.
  const mediaDir = mediaDirectory()
  const large = await sharp({
    create: { width: 3000, height: 3750, channels: 3, background: '#808080' },
  })
    .png()
    .toBuffer()
  const drawing = await payload.create({
    collection: 'media',
    user: admin,
    overrideAccess: false,
    data: { alt: 'Grande image' },
    file: { data: large, mimetype: 'image/png', name: 'grande.png', size: large.length },
  })
  assert.equal(drawing.width, 1920)
  assert.equal(drawing.height, 2400)
  for (const [name, width] of [
    ['small', 640],
    ['medium', 1024],
    ['large', 1600],
  ] as const) {
    const made = drawing.sizes?.[name]
    assert.equal(made?.width, width, name)
    assert.equal(made.mimeType, 'image/webp', name)
    assert.ok(made.filename)
    assert.ok((made.filesize ?? Infinity) < large.length, name)
    await access(path.join(mediaDir, made.filename))
  }
  // Regeneration (migration of images imported before the sizes): same records and names;
  // an image whose file is gone is counted, not failed.
  const lost = await payload.create({
    collection: 'media',
    user: admin,
    overrideAccess: false,
    data: { alt: 'Fichier perdu' },
    file: { data, mimetype: 'image/png', name: 'perdue.png', size: data.length },
  })
  assert.ok(lost.filename)
  await rm(path.join(mediaDir, lost.filename))
  const { done, missing } = await regenerateMediaSizes(payload)
  assert.equal(missing, 1)
  assert.equal(done, (await payload.count({ collection: 'media' })).totalDocs - 1)
  const again = await payload.findByID({ collection: 'media', id: drawing.id, depth: 0 })
  assert.equal(again.filename, drawing.filename)
  assert.equal(again.sizes?.small?.filename, drawing.sizes?.small?.filename)
  await access(path.join(mediaDir, again.sizes?.large?.filename ?? ''))
  await payload.delete({ collection: 'media', id: lost.id, user: admin, overrideAccess: false })
  await payload.updateGlobal({
    slug: 'site-content',
    user: admin,
    overrideAccess: false,
    data: { seoImage: image.id },
  })
  const account = credentials[0]
  const oldLogin = await payload.login({
    collection: 'users',
    data: { email: account.email, password: account.password },
  })
  assert.ok(oldLogin.token)
  const replacement = randomBytes(24).toString('hex')
  const beforeReset = await payload.count({ collection: 'users' })
  await assert.rejects(
    resetAdminPassword(payload, 'missing@example.test', replacement),
    /introuvable/,
  )
  await assert.rejects(resetAdminPassword(payload, account.email, 'short'), /12 caractères/)
  await payload.update({
    collection: 'users',
    id: first.user.id,
    data: { loginAttempts: 5, lockUntil: new Date(Date.now() + 600_000).toISOString() },
  })
  await resetAdminPassword(payload, ` ${account.email.toUpperCase()} `, replacement)
  const updated = await payload.findByID({
    collection: 'users',
    id: first.user.id,
    showHiddenFields: true,
  })
  assert.equal(updated.email, account.email)
  assert.equal(updated.name, account.name)
  assert.equal(updated.role, 'admin')
  assert.equal(updated.loginAttempts, 0)
  assert.equal(updated.lockUntil, null)
  assert.equal(updated.sessions?.length ?? 0, 0)
  assert.equal((await payload.count({ collection: 'users' })).totalDocs, beforeReset.totalDocs)
  assert.equal(
    (await payload.auth({ headers: new Headers({ Authorization: `JWT ${oldLogin.token}` }) })).user,
    null,
  )
  await assert.rejects(
    payload.login({
      collection: 'users',
      data: { email: account.email, password: account.password },
    }),
  )
  assert.ok(
    (
      await payload.login({
        collection: 'users',
        data: { email: account.email, password: replacement },
      })
    ).token,
  )
  assert.ok((await payload.login({ collection: 'users', data: credentials[1] })).token)
  // Unticking maintenance asks the modules first (extension `site-settings`) when the site wants
  // it (maintenance.openingChecks): a refusal shows on the field and nothing is saved; ticking it
  // again, or saving an open site, is never refused. A site that did not ask opens as before.
  {
    const site = payload.config.custom['site'] as { extensions: Record<string, unknown[]> }
    const extensions = (site.extensions['site-settings'] ??= [])
    const notReady = { openingRefusal: () => 'Pas encore prêt.' }
    extensions.push(notReady)
    try {
      await payload.updateGlobal({ slug: 'site-settings', data: { maintenance: true } })
      if (siteConfig.maintenance?.openingChecks !== true) {
        await payload.updateGlobal({ slug: 'site-settings', data: { maintenance: false } })
        await payload.updateGlobal({ slug: 'site-settings', data: { maintenance: true } })
      } else {
        await assert.rejects(
          payload.updateGlobal({ slug: 'site-settings', data: { maintenance: false } }),
          (error: unknown) => {
            assert.equal((error as { name?: string }).name, 'ValidationError')
            assert.deepEqual((error as { data?: { errors?: unknown } }).data?.errors, [
              { message: 'Pas encore prêt.', path: 'maintenance' },
            ])
            return true
          },
        )
        assert.equal((await payload.findGlobal({ slug: 'site-settings' })).maintenance, true)
        extensions.splice(extensions.indexOf(notReady), 1)
        await payload.updateGlobal({ slug: 'site-settings', data: { maintenance: false } })
        extensions.push(notReady)
        // Already open: the other settings stay editable, and maintenance can come back.
        await payload.updateGlobal({ slug: 'site-settings', data: { maintenance: false } })
        await payload.updateGlobal({ slug: 'site-settings', data: { maintenance: true } })
      }
    } finally {
      extensions.splice(extensions.indexOf(notReady), 1)
    }
  }
  // The two maintenance rules together, with the site's real modules and payments in test mode on a
  // production site (Stripe: STRIPE_MODE=test): the « Comptes de test » list stays editable while the
  // site is closed, filling it never opens the site, and a refused opening saves nothing, the list
  // included. A site whose modules never refuse an opening, or that did not ask them
  // (maintenance.openingChecks), has nothing to check here.
  {
    const paymentsInTestMode = {
      NODE_ENV: 'production',
      APP_URL: 'https://exemple.fr',
      COMMERCE_PAYMENT_MODE: undefined,
      STRIPE_MODE: 'test',
      STRIPE_TEST_SECRET_KEY: 'sk_test_socle',
      STRIPE_TEST_WEBHOOK_SECRET: 'whsec_socle',
    }
    const site = payload.config.custom['site'] as { extensions: Record<string, unknown[]> }
    const expected = unreadyOpening(
      siteConfig,
      (site.extensions['site-settings'] ?? []) as SiteSettingsExtension[],
      { ...process.env, ...paymentsInTestMode } as NodeJS.ProcessEnv,
    )
    if (expected.length > 0) {
      const before = Object.fromEntries(
        Object.keys(paymentsInTestMode).map((name) => [name, process.env[name]]),
      )
      const setEnvironment = (values: Record<string, string | undefined>) => {
        for (const [name, value] of Object.entries(values))
          if (value === undefined) Reflect.deleteProperty(process.env, name)
          else Reflect.set(process.env, name, value)
      }
      const testers = 'testeur@exemple.fr\nautre@exemple.fr'
      await payload.updateGlobal({
        slug: 'site-settings',
        data: { maintenance: true, maintenanceTesters: '' },
      })
      setEnvironment(paymentsInTestMode)
      try {
        // Closed site, payments in test mode: the list is saved, tidied (lower case, each once).
        await payload.updateGlobal({
          slug: 'site-settings',
          data: {
            maintenanceTesters: '  Testeur@Exemple.fr\n\nautre@exemple.fr\ntesteur@exemple.fr',
          },
        })
        const saved = await payload.findGlobal({ slug: 'site-settings' })
        assert.equal(saved.maintenance, true)
        assert.equal(saved.maintenanceTesters, testers)
        // Opening with a new list in the same save: refused with the modules' reasons, nothing saved.
        await assert.rejects(
          payload.updateGlobal({
            slug: 'site-settings',
            data: { maintenance: false, maintenanceTesters: 'nouveau@exemple.fr' },
          }),
          (error: unknown) => {
            assert.equal((error as { name?: string }).name, 'ValidationError')
            assert.deepEqual(
              (error as { data?: { errors?: unknown } }).data?.errors,
              expected.map((message) => ({ message, path: 'maintenance' })),
            )
            return true
          },
        )
        const kept = await payload.findGlobal({ slug: 'site-settings' })
        assert.equal(kept.maintenance, true)
        assert.equal(kept.maintenanceTesters, testers)
        // The public read of the settings never shows the list.
        const publicSettings = await payload.findGlobal({
          slug: 'site-settings',
          overrideAccess: false,
        })
        assert.equal(publicSettings.maintenance, true)
        assert.equal('maintenanceTesters' in publicSettings, false)
      } finally {
        setEnvironment(before)
      }
      // Payments ready (here: the suite's own environment): the site opens and the list is kept.
      await payload.updateGlobal({ slug: 'site-settings', data: { maintenance: false } })
      assert.equal(
        (await payload.findGlobal({ slug: 'site-settings' })).maintenanceTesters,
        testers,
      )
      await payload.updateGlobal({
        slug: 'site-settings',
        data: { maintenance: true, maintenanceTesters: '' },
      })
    }
  }
  {
    // A deploy's migration queues a task of the new version while the old web container still
    // runs its queues: the old one must leave the job for the new one, never fail it for good.
    const queue = 'version-suivante'
    await payload.db.drizzle.execute(
      sql.raw(`ALTER TYPE "enum_payload_jobs_task_slug" ADD VALUE IF NOT EXISTS 'tache-future'`),
    )
    const future = await payload.db.drizzle.execute(
      sql`INSERT INTO "payload_jobs" ("task_slug", "queue", "input") VALUES ('tache-future', ${queue}, '{}') RETURNING "id"`,
    )
    const futureID = (future.rows[0] as { id: number }).id
    await payload.jobs.run({ queue, limit: 5 })
    const left = await payload.findByID({ collection: 'payload-jobs', id: futureID, depth: 0 })
    assert.equal(
      left.hasError,
      false,
      'Une tâche inconnue reste en file pour la version qui la connaît',
    )
    assert.equal(left.processing, false)
    assert.equal(left.totalTried, 0)
    // A job the previous kit failed that way never ran: the version that knows it takes it again.
    const known = String(payload.config.jobs.tasks?.[0]?.slug ?? '')
    assert.ok(known, 'Le kit déclare au moins une tâche')
    const failed = await payload.db.drizzle.execute(
      sql`INSERT INTO "payload_jobs" ("task_slug", "queue", "input", "has_error", "total_tried", "error")
          VALUES (${known}, ${queue}, '{}', true, 1, ${JSON.stringify({ message: `Task '${known}' is not registered in payload.config.jobs.` })}::jsonb),
                 (${known}, ${queue}, '{}', true, 1, '{"message":"autre échec"}'::jsonb)
          RETURNING "id"`,
    )
    const [unregisteredID, otherID] = failed.rows.map((row) => (row as { id: number }).id)
    assert.ok(unregisteredID && otherID)
    assert.deepEqual(await reviveUnregisteredJobs(payload), [unregisteredID])
    const revived = await payload.findByID({
      collection: 'payload-jobs',
      id: unregisteredID,
      depth: 0,
    })
    assert.equal(revived.hasError, false)
    assert.equal(revived.totalTried, 0)
    assert.equal(revived.error ?? null, null)
    const other = await payload.findByID({ collection: 'payload-jobs', id: otherID, depth: 0 })
    assert.equal(other.hasError, true, 'Un vrai échec de la tâche reste un échec')
    await payload.delete({ collection: 'payload-jobs', where: { queue: { equals: queue } } })
  }
  console.log(
    'Vérifications réussies : premier compte autorisé une seule fois, CLI compatible, deux connexions admin, accès anonymes, contenu FR/EN, prix entiers, upload persistant, tâches inconnues laissées en file.',
  )
} finally {
  await payload.destroy()
}
