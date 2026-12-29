import {
  commitTransaction,
  initTransaction,
  killTransaction,
  type Endpoint,
  type PayloadRequest,
} from 'payload'
import { isVerifiedAdmin } from '@/core/payload/access'
import { suggestionModeration, type SuggestionModeration } from '../../composition'
import { parseID, reasonOf } from './review-endpoints'

const noStore = { 'Cache-Control': 'no-store' }
const answer = (status: number, body: Record<string, unknown>) =>
  Response.json(body, { status, headers: noStore })

type Refusal = 'not_found' | 'reason_required' | 'too_long' | 'no_account'

/** What each refusal answers. */
const refusals: Record<Refusal, { status: number; message: string }> = {
  not_found: { status: 404, message: 'Signalement introuvable ou déjà traité.' },
  reason_required: {
    status: 400,
    message: 'Une raison est obligatoire pour bloquer un compte.',
  },
  too_long: { status: 400, message: 'La raison est trop longue (1 000 caractères au plus).' },
  no_account: {
    status: 409,
    message: 'Le compte de cette suggestion est déjà effacé : il n’y a plus rien à bloquer.',
  },
}

/**
 * Runs one moderation action on a reported suggestion for a verified administrator, in one
 * transaction (the account blocked and its reports settled together). Answers `{ ok: true }`, or
 * `{ code, message }` when refused.
 */
async function moderate(
  req: PayloadRequest,
  action: (
    moderation: SuggestionModeration,
    id: number,
  ) => Promise<{ ok: true } | { ok: false; error: Refusal }>,
): Promise<Response> {
  if (!(await isVerifiedAdmin(req))) return answer(403, { message: 'Accès refusé.' })
  const id = parseID(req.routeParams?.['id'])
  if (id === undefined)
    return answer(404, { code: 'not_found', message: refusals.not_found.message })
  const shouldCommit = await initTransaction(req)
  try {
    const outcome = await action(suggestionModeration(req.payload, req), id)
    if (!outcome.ok) {
      await killTransaction(req)
      const { status, message } = refusals[outcome.error]
      return answer(status, { code: outcome.error, message })
    }
    if (shouldCommit) await commitTransaction(req)
    return answer(200, { ok: true })
  } catch (error) {
    await killTransaction(req)
    throw error
  }
}

/**
 * `POST /api/card-suggestions/:id/block` (`{ reason }`): forbids the suggestion's account to
 * suggest (the reason stays with the block) and settles its open reports.
 * `POST /api/card-suggestions/:id/dismiss`: settles that report alone.
 */
export const cardSuggestionsEndpoints: Endpoint[] = [
  {
    path: '/:id/block',
    method: 'post',
    // The body is read only once the administrator is known (inside `moderate`).
    handler: (req) =>
      moderate(req, async (moderation, id) => moderation.block(id, await reasonOf(req))),
  },
  {
    path: '/:id/dismiss',
    method: 'post',
    handler: (req) => moderate(req, (moderation, id) => moderation.dismiss(id)),
  },
]
