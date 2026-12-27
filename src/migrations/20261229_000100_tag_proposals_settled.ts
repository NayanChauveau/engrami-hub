import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-postgres'

/**
 * Deletes the proposals for a tag their deck already shows or blocks. The tag store refuses such a
 * proposal now (under the deck's lock), and a merge drops them; before that, a proposal written
 * just after the 3rd proposer showed the tag, or a merge onto a tag the deck shows, could stay
 * behind. The privacy policy already says a proposal is erased once settled. Idempotent: a second
 * run finds nothing.
 */
export async function dropSettledProposals(db: MigrateUpArgs['db']): Promise<number> {
  const result = await db.execute(sql`
    DELETE FROM tag_proposals p
    WHERE EXISTS (SELECT 1 FROM deck_tags s WHERE s.deck_id = p.deck_id AND s.tag_id = p.tag_id)
       OR EXISTS (SELECT 1 FROM deck_tag_blocks b WHERE b.deck_id = p.deck_id AND b.tag_id = p.tag_id)
    RETURNING p.id`)
  return result.rows.length
}

export async function up({ db, payload }: MigrateUpArgs): Promise<void> {
  const dropped = await dropSettledProposals(db)
  payload.logger.info(`Propositions de tags déjà réglées effacées : ${dropped}`)
}

/** Data only: the deleted proposals were settled; going back restores nothing. */
export function down({ payload }: MigrateDownArgs): Promise<void> {
  payload.logger.info('Propositions de tags : rien à restaurer.')
  return Promise.resolve()
}
