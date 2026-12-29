import assert from 'node:assert/strict'
import { test } from 'node:test'
import { envelope, sendEmailNow, type SentEmail } from '../src/core/email/send'
import { mailSettings } from '../src/core/email/smtp'

// CPT-043: one sender for the site's emails, which writes each email sent at once in the site's
// one journal (the `email-journal` extension), never the words of a one-time code or link.

/** A Payload whose journal records, as the notifications module's does. */
function journaled(failing = false) {
  const recorded: SentEmail[] = []
  const payload = {
    config: {
      custom: {
        site: {
          extensions: {
            'email-journal': [
              {
                record: (_payload: unknown, email: SentEmail) => {
                  if (failing) return Promise.reject(new Error('base indisponible'))
                  recorded.push(email)
                  return Promise.resolve()
                },
              },
            ],
          },
        },
      },
    },
  }
  return { payload, recorded }
}

const code = {
  kind: 'signInCode',
  to: 'ada@exemple.fr',
  subject: 'Votre code',
  text: 'Votre code : 123456',
  secret: true,
}

void test('CPT-043: without a mail server nothing leaves, and the journal still says it, simulated', async () => {
  const { payload, recorded } = journaled()
  assert.equal(
    await sendEmailNow({ ...code, secret: false }, { environment: {}, payload }),
    'simulated',
  )
  const [first] = recorded
  assert.equal(recorded.length, 1)
  assert.ok(first)
  assert.equal(first.simulated, true)
  assert.equal(first.text, 'Votre code : 123456')
})

void test('CPT-043: a one-time code or link is journaled without its words', async () => {
  const { payload, recorded } = journaled()
  await sendEmailNow(code, { environment: {}, payload })
  assert.deepEqual(
    recorded.map((email) => [email.kind, email.to, email.subject, email.text]),
    [['signInCode', 'ada@exemple.fr', 'Votre code', null]],
  )
  assert.doesNotMatch(JSON.stringify(recorded), /123456/)
})

void test('CPT-043: a journal that fails never stops the email; without Payload, no journal', async () => {
  const { payload } = journaled(true)
  const logged: unknown[] = []
  assert.equal(
    await sendEmailNow(code, { environment: {}, payload, log: (error) => logged.push(error) }),
    'simulated',
  )
  assert.equal(logged.length, 1)
  assert.equal(await sendEmailNow(code, { environment: {} }), 'simulated')
})

void test('CPT-043: with a mail server, the email leaves through the site’s transport', async () => {
  // No server answers this address: the send is tried, and refused.
  await assert.rejects(
    sendEmailNow(code, {
      environment: {
        EMAIL_MODE: 'smtp',
        SMTP_URL: 'smtp://127.0.0.1:9',
        EMAIL_FROM: 'Atelier <bonjour@atelier.test>',
      },
    }),
  )
})

// Kit series 35: an email may carry attachments (a ticket's PDF, a receipt): at most 10, 10 MB in
// all; they leave with the email, and the journal keeps their names only, never their content.
const ticket = {
  filename: 'billet-1.pdf',
  contentType: 'application/pdf',
  content: new TextEncoder().encode('%PDF-1.7 exemple'),
}

void test('kit 35: the attachments leave with the email, as the transport takes them', () => {
  const sent = envelope(
    { ...code, secret: false, attachments: [ticket] },
    mailSettings({ NODE_ENV: 'test' }),
  )
  assert.deepEqual(sent.attachments, [
    {
      filename: 'billet-1.pdf',
      contentType: 'application/pdf',
      content: Buffer.from(ticket.content),
    },
  ])
  // Without attachments, the message has none.
  assert.equal(
    envelope({ ...code, secret: false }, mailSettings({ NODE_ENV: 'test' })).attachments,
    undefined,
  )
})

void test('kit 35: the journal keeps the names of the attachments, never their content', async () => {
  const { payload, recorded } = journaled()
  await sendEmailNow(
    { ...code, secret: false, attachments: [ticket] },
    { environment: {}, payload },
  )
  assert.deepEqual(recorded[0]?.attachments, ['billet-1.pdf'])
  assert.doesNotMatch(JSON.stringify(recorded), /PDF-1\.7/)
})

void test('kit 35: more than 10 attachments, or more than 10 MB in all, are refused before sending', async () => {
  const many = Array.from({ length: 11 }, (_, n) => ({
    ...ticket,
    filename: `billet-${String(n)}.pdf`,
  }))
  await assert.rejects(
    sendEmailNow({ ...code, attachments: many }, { environment: {} }),
    /pièces jointes/,
  )
  const heavy = { ...ticket, content: new Uint8Array(10 * 1024 * 1024 + 1) }
  await assert.rejects(
    sendEmailNow({ ...code, attachments: [heavy] }, { environment: {} }),
    /pièces jointes/,
  )
})
