import { createHmac, randomInt, timingSafeEqual } from 'node:crypto'

/** Six digits, as STEP_UP_CODE.length of application/step-up.ts (this adapter imports nothing of it). */
const DIGITS = 6

/** The keyed digest of a code: bound to its key, so a copied digest serves no other account. */
export const stepUpDigest =
  (secret: string) =>
  (key: string, code: string): string =>
    createHmac('sha256', secret).update(`step-up\u0000${key}\u0000${code}`).digest('base64url')

/** Six digits, from the system's random source. */
export const drawStepUpCode = (draw: (max: number) => number = randomInt): string =>
  String(draw(10 ** DIGITS)).padStart(DIGITS, '0')

/** Two digests compared in constant time. */
export const sameDigest = (a: string, b: string): boolean => {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

/** The confirmation codes' crypto, for StepUpDeps: digest, comparison, drawing. */
export const stepUpCrypto = (secret: string) => ({
  digest: stepUpDigest(secret),
  same: sameDigest,
  draw: () => drawStepUpCode(),
})
