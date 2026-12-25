'use client'
import { useEffect, useState, type SyntheticEvent } from 'react'
import { useHydrated } from './hydrated'

/**
 * Sign-in by a 6-digit code, without any look (refonte du kit, K6a): the email, then the code,
 * and what Better Auth refused, as states a site's page draws with its own components. The kit's
 * `CodeSignIn` is one such page; a site writes its own with the same hook.
 */

/** Why the form shows again: the email is not one, the code is wrong, a new code is needed. */
export type CodeSignInProblem =
  | 'invalidEmail'
  | 'wrongCode'
  | 'newCode'
  /** An address the site will not open an account for (a closed one). */
  | 'refused'
  | 'error'
  | null

export const isEmailAddress = (text: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text.trim())

/** What the code field keeps of what was typed: six digits at most. */
export const codeDigits = (text: string) => text.replace(/\D/g, '').slice(0, 6)

/** Better Auth's refusal, as the form tells it. */
export async function signInProblemOf(
  response: Response,
  step: 'email' | 'code',
): Promise<CodeSignInProblem> {
  if (response.ok) return null
  const body: unknown = await response.json().catch(() => null)
  const code: unknown = typeof body === 'object' && body !== null ? Reflect.get(body, 'code') : null
  if (code === 'TOO_MANY_ATTEMPTS' || code === 'OTP_EXPIRED') return 'newCode'
  if (code === 'ACCOUNT_REFUSED') return 'refused'
  if (response.status === 400) return step === 'email' ? 'invalidEmail' : 'wrongCode'
  return 'error'
}

/** How long after a code is sent before another can be asked for. */
export const RESEND_DELAY_MS = 30_000

/** Whole seconds left before a new code can be asked for (0: it can be, or none was sent). */
export const resendWait = (sentAt: number | null, now: number, delay = RESEND_DELAY_MS) =>
  sentAt === null ? 0 : Math.max(0, Math.ceil((sentAt + delay - now) / 1000))

const post = (path: string, body: object) =>
  fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

export interface CodeSignIn {
  step: 'email' | 'code'
  email: string
  setEmail: (email: string) => void
  /** The code as kept: digits only, six at most. */
  code: string
  setCode: (typed: string) => void
  problem: CodeSignInProblem
  busy: boolean
  /** False until React has hydrated the page: a submit before would reload it natively. */
  hydrated: boolean
  /** The email's form submitted: checks it, then asks Better Auth for a code. */
  askCode: (event?: SyntheticEvent) => void
  /** The code's form submitted: signs in, then `onSignedIn`. */
  signIn: (event?: SyntheticEvent) => void
  /** Back to the email, the code and the problem forgotten. */
  changeEmail: () => void
  /** Seconds before `resend` can ask for a new code (0: it can now). */
  resendIn: number
  /** A new code to the same address, on the code's step, once `resendIn` is 0. */
  resend: (event?: SyntheticEvent) => void
}

export function useCodeSignIn({
  email: knownEmail = '',
  onSignedIn,
}: {
  email?: string
  onSignedIn: () => void | Promise<void>
}): CodeSignIn {
  const [email, setEmail] = useState(knownEmail)
  const [code, setCodeState] = useState('')
  const [step, setStep] = useState<'email' | 'code'>('email')
  const [problem, setProblem] = useState<CodeSignInProblem>(null)
  const [busy, setBusy] = useState(false)
  const [sentAt, setSentAt] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const hydrated = useHydrated()
  const resendIn = resendWait(sentAt, now)

  // The countdown of « Renvoyer », ticking only while it runs.
  useEffect(() => {
    if (resendIn === 0) return
    const timer = setInterval(() => {
      setNow(Date.now())
    }, 1000)
    return () => {
      clearInterval(timer)
    }
  }, [resendIn])

  const sendCode = async (address: string) => {
    const failed = await signInProblemOf(
      await post('/api/auth/email-otp/send-verification-otp', { email: address, type: 'sign-in' }),
      'email',
    )
    if (!failed) {
      const at = Date.now()
      setSentAt(at)
      setNow(at)
    }
    return failed
  }

  async function run(work: () => Promise<CodeSignInProblem>) {
    setBusy(true)
    setProblem(null)
    try {
      setProblem(await work())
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
    setCode: (typed) => {
      setCodeState(codeDigits(typed))
    },
    problem,
    busy,
    hydrated,
    askCode: (event) => {
      event?.preventDefault()
      const address = email.trim()
      if (!isEmailAddress(address)) {
        setProblem('invalidEmail')
        return
      }
      void run(async () => {
        const failed = await sendCode(address)
        if (!failed) setStep('code')
        return failed
      })
    },
    signIn: (event) => {
      event?.preventDefault()
      void run(async () => {
        const failed = await signInProblemOf(
          await post('/api/auth/sign-in/email-otp', { email: email.trim(), otp: code }),
          'code',
        )
        if (!failed) await onSignedIn()
        return failed
      })
    },
    changeEmail: () => {
      setStep('email')
      setCodeState('')
      setProblem(null)
    },
    resendIn,
    resend: (event) => {
      event?.preventDefault()
      if (resendIn > 0 || busy) return
      setCodeState('')
      void run(() => sendCode(email.trim()))
    },
  }
}
