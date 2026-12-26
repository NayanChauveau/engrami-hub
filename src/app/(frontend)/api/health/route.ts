import { getPayload } from 'payload'
import config from '@payload-config'
import { jobsAutorun } from '@/core/payload/job-autorun'
export const dynamic = 'force-dynamic'
/**
 * The site's health, read by the container's health check (docker-compose.prod.yml). With
 * JOBS_AUTORUN=true it also starts the job queues, once (src/core/payload/job-autorun.ts): the
 * check comes from the container's first seconds, and the server asks it itself once it listens.
 */
export async function GET() {
  try {
    const payload = await getPayload({ config, cron: jobsAutorun() })
    await payload.count({ collection: 'users', overrideAccess: true })
    return Response.json({ status: 'ok', database: 'connected' })
  } catch {
    return Response.json({ status: 'unavailable' }, { status: 503 })
  }
}
