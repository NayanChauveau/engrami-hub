import assert from 'node:assert/strict'
import { test } from 'node:test'
import { allowedRecipients, keepAllowed, smtpTransport } from '../src/core/email/smtp'
import { preproductionStage } from '../src/core/stage'

const preprod = {
  DEPLOY_STAGE: 'preprod',
  DATABASE_URL: 'postgresql://shop:secret@postgres:5432/shop_preprod',
  APP_URL: 'https://preprod.shop.example',
}

void test('a preproduction stage needs its declaration, its database and its address', () => {
  assert.equal(preproductionStage(preprod), 'preprod')
  for (const environment of [
    {},
    { ...preprod, DEPLOY_STAGE: undefined },
    { ...preprod, DEPLOY_STAGE: 'production' },
    { ...preprod, DEPLOY_STAGE: 'PREPROD' },
    // Production's own database and address, whatever DEPLOY_STAGE says.
    { ...preprod, DATABASE_URL: 'postgresql://shop:secret@postgres:5432/shop' },
    { ...preprod, APP_URL: 'https://shop.example' },
    { ...preprod, APP_URL: 'http://preprod.shop.example' },
    { ...preprod, APP_URL: 'not a url' },
    { ...preprod, DATABASE_URL: 'mysql://x@y/shop_preprod' },
  ])
    assert.equal(preproductionStage(environment), null, JSON.stringify(environment))
})

void test('allowed recipients: empty lets everyone through, otherwise addresses and @domains', () => {
  assert.deepEqual(allowedRecipients({}), [])
  assert.deepEqual(allowedRecipients({ EMAIL_ALLOWED_RECIPIENTS: ' Me@Mail.test, @team.test ,' }), [
    'me@mail.test',
    '@team.test',
  ])
  const allowed = ['me@mail.test', '@team.test']
  assert.equal(keepAllowed('someone@else.test', []), 'someone@else.test')
  assert.equal(keepAllowed('someone@else.test', allowed), undefined)
  assert.deepEqual(keepAllowed('Me <ME@mail.test>, x@else.test', allowed), ['Me <ME@mail.test>'])
  assert.deepEqual(
    keepAllowed([{ address: 'a@team.test' }, 'b@ateam.test', 'evil@team.test.else'], allowed),
    [{ address: 'a@team.test' }],
  )
})

void test('a message for nobody allowed is never handed to the server', async () => {
  const transport = smtpTransport('smtp://user:pass@127.0.0.1:9', {
    EMAIL_ALLOWED_RECIPIENTS: 'me@mail.test',
  })
  // Port 9 refuses: a message that got through would throw instead of resolving.
  const info = (await transport.sendMail({ to: 'buyer@else.test', subject: 'x', text: 'x' })) as {
    accepted: string[]
  }
  assert.deepEqual(info.accepted, [])
  await assert.rejects(transport.sendMail({ to: 'me@mail.test', subject: 'x', text: 'x' }))
  transport.close()
})

void test('the app of a preproduction stage has its own scheme; production always the main one', async () => {
  const { mobileScheme } = await import('../src/core/mobile-scheme')
  const accounts = { mobileScheme: 'shop', stageSchemes: { preprod: 'shoppreprod' } }
  assert.equal(mobileScheme(preprod, accounts), 'shoppreprod')
  assert.equal(mobileScheme({}, accounts), 'shop')
  assert.equal(mobileScheme({ ...preprod, DEPLOY_STAGE: 'production' }, accounts), 'shop')
  assert.equal(mobileScheme(preprod, { mobileScheme: 'shop' }), 'shop')
  assert.equal(mobileScheme(preprod, {}), undefined)
})
