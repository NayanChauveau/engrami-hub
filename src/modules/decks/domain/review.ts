import { fail, ok, type Result } from './result'
import { canTransition, type DeckStatus } from './status'

export type ReviewRefusal = 'transition_refused' | 'reason_required'

/**
 * An administrator's review of a deck: approve it (`approved`) or hide it (`hidden`, with a
 * reason). Approving clears the reason of an
 * earlier hiding.
 */
export function reviewDeck(
  current: { status: DeckStatus },
  to: DeckStatus,
  reason: string | null,
): Result<{ status: DeckStatus; hiddenReason: string | null }, ReviewRefusal> {
  if (!canTransition(current.status, to)) return fail('transition_refused')
  if (to !== 'hidden') return ok({ status: to, hiddenReason: null })
  const trimmed = reason?.trim() ?? ''
  return trimmed ? ok({ status: to, hiddenReason: trimmed }) : fail('reason_required')
}
