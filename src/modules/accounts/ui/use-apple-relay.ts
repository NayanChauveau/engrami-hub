'use client'
import { useState, type SyntheticEvent } from 'react'
import type { Locale } from '@/core/i18n/locales'
import { accountPath } from '../paths'

/**
 * « Vous avez déjà un compte ? », without any look (272, rule CPT-073): once, right after a first
 * Apple sign-in with a hidden address. A code to the real address joins Apple to its account;
 * « Non, continuer » keeps the account as it is. Either way the visitor goes on to their account.
 */
export type RelayProblem = 'wrongCode' | 'tooMany' | 'error' | null

export interface AppleRelayState {
  step: 'email' | 'code'
  email: string
  setEmail: (email: string) => void
  code: string
  setCode: (code: string) => void
  busy: boolean
  problem: RelayProblem
  send: (event?: SyntheticEvent) => void
  link: (event?: SyntheticEvent) => void
  skip: () => void
}

const post = (path: string, body: unknown) =>
  fetch(`/api/auth/apple-relay/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

const problemOf = (status: number, wrong: RelayProblem): RelayProblem =>
  status === 429 ? 'tooMany' : status === 400 ? wrong : 'error'

export function useAppleRelay(locale: Locale, navigate: (url: string) => void): AppleRelayState {
  const [step, setStep] = useState<'email' | 'code'>('email')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<RelayProblem>(null)

  async function call(path: string, body: unknown, wrong: RelayProblem, done: () => void) {
    setBusy(true)
    setProblem(null)
    try {
      const response = await post(path, body)
      if (response.ok) done()
      else setProblem(problemOf(response.status, wrong))
    } catch {
      setProblem('error')
    } finally {
      setBusy(false)
    }
  }

  return {
    step,
    email,
    setEmail,
    code,
    setCode,
    busy,
    problem,
    send: (event) => {
      event?.preventDefault()
      void call('send-code', { email: email.trim() }, 'error', () => {
        setStep('code')
      })
    },
    link: (event) => {
      event?.preventDefault()
      void call('link', { email: email.trim(), otp: code.trim() }, 'wrongCode', () => {
        navigate(accountPath(locale))
      })
    },
    skip: () => {
      navigate(accountPath(locale))
    },
  }
}
