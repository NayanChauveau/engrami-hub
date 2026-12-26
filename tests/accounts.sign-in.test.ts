import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  codeDigits,
  isEmailAddress,
  magicLinkOutcomeOf,
  RESEND_DELAY_MS,
  resendWait,
  signInProblemOf,
} from '../src/modules/accounts/api'
import { signInNotice } from '../src/modules/accounts/ui/sign-in-notice'
import { accountMessages } from '../src/modules/accounts/messages'

// The sign-in without any look (refonte du kit, K6a): what a site's page draws, decided here once.

void test('an email is checked trimmed; the code keeps six digits', () => {
  assert.ok(isEmailAddress(' lise@example.test '))
  assert.ok(!isEmailAddress('lise@example'))
  assert.ok(!isEmailAddress('lise example.test'))
  assert.equal(codeDigits('12 34-567'), '123456')
  assert.equal(codeDigits('ab'), '')
})

void test('Better Auth’s refusals of a code, as the page tells them', async () => {
  const answer = (status: number, body?: object) =>
    new Response(body ? JSON.stringify(body) : 'nope', { status })
  assert.equal(await signInProblemOf(answer(200, {}), 'email'), null)
  assert.equal(await signInProblemOf(answer(400), 'email'), 'invalidEmail')
  assert.equal(await signInProblemOf(answer(400), 'code'), 'wrongCode')
  assert.equal(await signInProblemOf(answer(403, { code: 'TOO_MANY_ATTEMPTS' }), 'code'), 'newCode')
  assert.equal(await signInProblemOf(answer(400, { code: 'OTP_EXPIRED' }), 'code'), 'newCode')
  assert.equal(await signInProblemOf(answer(500), 'code'), 'error')
  // An address the site refuses (a closed account): said, never as a wrong address.
  assert.equal(await signInProblemOf(answer(403, { code: 'ACCOUNT_REFUSED' }), 'email'), 'refused')
})

void test('a magic link’s answer: sent whatever the address, too many, or an error', () => {
  assert.equal(magicLinkOutcomeOf(200), 'sent')
  assert.equal(magicLinkOutcomeOf(429), 'tooMany')
  assert.equal(magicLinkOutcomeOf(500), 'error')
  assert.equal(magicLinkOutcomeOf(403), 'refused')
})

void test('the sign-in page’s notice follows the address’s error', () => {
  const t = accountMessages.fr
  assert.equal(signInNotice('fr', undefined), null)
  assert.equal(signInNotice('fr', 'too_many'), t.signIn.tooMany)
  assert.equal(signInNotice('fr', 'INVALID_TOKEN'), t.signIn.linkError)
})

void test('a new code waits 30 seconds after the last one, counted in whole seconds', () => {
  assert.equal(RESEND_DELAY_MS, 30_000)
  assert.equal(resendWait(null, 1_000), 0)
  assert.equal(resendWait(0, 0), 30)
  assert.equal(resendWait(0, 1), 30)
  assert.equal(resendWait(0, 29_001), 1)
  assert.equal(resendWait(0, 30_000), 0)
  assert.equal(resendWait(0, 90_000), 0)
})
