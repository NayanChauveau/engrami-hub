import {
  commitTransaction,
  initTransaction,
  killTransaction,
  type Endpoint,
  type PayloadRequest,
} from 'payload'
import { isVerifiedAdmin } from '@/core/payload/access'
import type { DeckReportsRefusal, DeckReportsResult } from '../../application/deck-reports'
import { deckReports } from '../../composition'
import { parseID, reasonOf } from './review-endpoints'

const noStore = { 'Cache-Control': 'no-store' }
const answer = (status: number, body: Record<string, unknown>) =>
  Response.json(body, { status, headers: noStore })

/** What each refusal answers; the moderation actions only meet some of them, none is left out. */
const refusals: Record<DeckReportsRefusal, { status: number; message: string }> = {
  not_found: { status: 404, message: 'Signalement introuvable ou déjà traité.' },
  reason_required: {
    status: 400,
    message: 'Une raison est obligatoire pour masquer un deck : son auteur la lira.',
  },
  too_long: { status: 400, message: 'La raison est trop longue (1 000 caractères au plus).' },
  invalid_reason: { status: 400, message: 'Motif invalide.' },
  work_required: { status: 400, message: 'Œuvre manquante.' },
  contact_required: { status: 400, message: 'Contact manquant.' },
  invalid_contact: { status: 400, message: 'Contact invalide.' },
  details_required: { status: 400, message: 'Précisions manquantes.' },
  rate_limited: { status: 429, message: 'Trop de demandes.' },
}

/**
 * Runs one moderation action on a deck report for a verified administrator, in one transaction
 * (the deck hidden and its reports settled together). Answers `{ ok: true }`, or
 * `{ code, message }` when refused.
 */
async function moderate(
  req: PayloadRequest,
  action: (id: number) => Promise<DeckReportsResult>,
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
 * `POST /api/deck-reports/:id/hide` (`{ reason }`): hides the reported deck, the reason shown to
 * its author, and settles every open report of it. `POST /api/deck-reports/:id/dismiss`: settles
 * that report alone. Showing a deck again is done in its edit form.
 */
export const deckReportsEndpoints: Endpoint[] = [
  {
    path: '/:id/hide',
    method: 'post',
    // The body is read only once the administrator is known (inside `moderate`).
    handler: (req) =>
      moderate(req, async (id) => deckReports(req.payload, req).hide(id, await reasonOf(req))),
  },
  {
    path: '/:id/dismiss',
    method: 'post',
    handler: (req) => moderate(req, (id) => deckReports(req.payload, req).dismiss(id)),
  },
]
