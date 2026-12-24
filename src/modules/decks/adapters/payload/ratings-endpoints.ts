import {
  commitTransaction,
  initTransaction,
  killTransaction,
  type Endpoint,
  type PayloadRequest,
} from 'payload'
import { isVerifiedAdmin } from '@/core/payload/access'
import type { RatingOutcome, RatingRefusal } from '../../application/ratings'
import { ratings } from '../../composition'
import { parseID, reasonOf } from './review-endpoints'

const noStore = { 'Cache-Control': 'no-store' }
const answer = (status: number, body: Record<string, unknown>) =>
  Response.json(body, { status, headers: noStore })

/** What each refusal answers; the moderation actions only meet some of them, none is left out. */
const refusals: Record<RatingRefusal, { status: number; message: string }> = {
  not_found: { status: 404, message: 'Avis introuvable.' },
  reason_required: {
    status: 400,
    message: 'Une raison est obligatoire pour masquer un avis.',
  },
  too_long: { status: 400, message: 'La raison est trop longue (1 000 caractères au plus).' },
  invalid_rating: { status: 400, message: 'Note invalide.' },
  empty_answer: { status: 400, message: 'Réponse vide.' },
  not_following: { status: 403, message: 'Accès refusé.' },
  own_subject: { status: 403, message: 'Accès refusé.' },
  no_subject: { status: 404, message: 'Avis introuvable.' },
  no_identity: { status: 403, message: 'Accès refusé.' },
  not_owner: { status: 403, message: 'Accès refusé.' },
  own_rating: { status: 403, message: 'Accès refusé.' },
  invalid_reason: { status: 400, message: 'Raison invalide.' },
  rate_limited: { status: 429, message: 'Trop de demandes.' },
}

/**
 * Runs one moderation action on a rating for a verified administrator, in one transaction.
 * Answers `{ ok: true }`, or `{ code, message }` when refused.
 */
async function moderate(
  req: PayloadRequest,
  action: (id: number) => Promise<RatingOutcome>,
): Promise<Response> {
  if (!(await isVerifiedAdmin(req))) return answer(403, { message: 'Accès refusé.' })
  const id = parseID(req.routeParams?.['id'])
  if (id === undefined)
    return answer(404, { code: 'not_found', message: refusals.not_found.message })
  const shouldCommit = await initTransaction(req)
  try {
    const outcome = await action(id)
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
 * `POST /api/ratings/:id/hide` (`{ reason }`) and `POST /api/ratings/:id/dismiss`: the admin
 * moderation of reported ratings. Showing a rating again is done in its edit form.
 */
export const ratingsEndpoints: Endpoint[] = [
  {
    path: '/:id/hide',
    method: 'post',
    // The body is read only once the administrator is known (inside `moderate`).
    handler: (req) =>
      moderate(req, async (id) => ratings(req.payload, req).hide(id, await reasonOf(req))),
  },
  {
    path: '/:id/dismiss',
    method: 'post',
    handler: (req) => moderate(req, (id) => ratings(req.payload, req).dismiss(id)),
  },
]
