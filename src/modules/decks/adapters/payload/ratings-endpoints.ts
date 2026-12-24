import {
  addDataAndFileToRequest,
  commitTransaction,
  initTransaction,
  killTransaction,
  type Endpoint,
  type PayloadRequest,
} from 'payload'
import { isVerifiedAdmin } from '@/core/payload/access'
import type { RatingOutcome } from '../../application/ratings'
import { ratings } from '../../composition'
import { parseID } from './review-endpoints'

const noStore = { 'Cache-Control': 'no-store' }
const answer = (status: number, body: Record<string, unknown>) =>
  Response.json(body, { status, headers: noStore })

const refusals = {
  not_found: { status: 404, message: 'Avis introuvable.' },
  reason_required: {
    status: 400,
    message: 'Une raison est obligatoire pour masquer un avis.',
  },
} as const

async function reasonOf(req: PayloadRequest): Promise<string> {
  try {
    await addDataAndFileToRequest(req)
  } catch {
    // A body that is not JSON carries no reason: refused as an empty one.
    return ''
  }
  const reason: unknown = Reflect.get(Object(req.data), 'reason')
  return typeof reason === 'string' ? reason : ''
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
      const code = outcome.error === 'reason_required' ? 'reason_required' : 'not_found'
      return answer(refusals[code].status, { code, message: refusals[code].message })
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
