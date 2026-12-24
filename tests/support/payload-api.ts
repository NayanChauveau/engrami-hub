import { handleEndpoints } from 'payload'
import config from '../../src/payload.config'

export interface ApiCall {
  cookie?: string
  method?: string
  body?: unknown
}

/** Payload's REST API in process, exactly as the Next.js route calls it, as seen from `appURL`. */
export const payloadApi =
  (appURL: string) =>
  async (path: string, call: ApiCall = {}) => {
    const headers = new Headers({ origin: appURL, 'sec-fetch-site': 'same-origin' })
    if (call.cookie) headers.set('cookie', call.cookie)
    if (call.body !== undefined) headers.set('content-type', 'application/json')
    const response = await handleEndpoints({
      config,
      request: new Request(`${appURL}/api${path}`, {
        method: call.method ?? 'GET',
        headers,
        ...(call.body === undefined ? {} : { body: JSON.stringify(call.body) }),
      }),
    })
    const json: unknown = await response.json()
    return { status: response.status, json }
  }
