import { getPayload } from 'payload'
import config from '@payload-config'
import { exchangePublishToken } from '../../server'
import { handlePublishToken } from './publish-token-handler'

/**
 * `POST /api/publish-token`: a deck's GitHub Actions workflow sends `{"oidc", "deck"}` and gets a
 * short-lived `ens_` publish token. Not subject to the site's maintenance, like the publish routes.
 */
export async function publishTokenPOST(request: Request): Promise<Response> {
  return handlePublishToken(request, async (input) =>
    exchangePublishToken(await getPayload({ config }), input),
  )
}
