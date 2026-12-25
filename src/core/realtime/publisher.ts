import type { RealtimeConfig } from './config'
import { personalChannel } from './channel'

/**
 * Our door to the realtime server (README.md of this folder): changing servers means another
 * adapter, never the features that publish. A publication goes to one account's personal channel,
 * with an idempotency key (the same key twice within minutes is published once).
 */
export interface RealtimePublisher {
  publish(
    accountId: string,
    data: Readonly<Record<string, string>>,
    idempotencyKey: string,
  ): Promise<void>
  /** Drops every connection of the account now (a deleted account, say). */
  disconnect(accountId: string): Promise<void>
}

export class RealtimeUnavailable extends Error {
  constructor(reason: string) {
    super(`Serveur temps réel indisponible : ${reason}`)
  }
}

type Fetch = typeof fetch

/** Centrifugo's HTTP API (v6): POST <api>/api/<method>, X-API-Key, errors in the body. */
export function centrifugoPublisher(
  config: Pick<RealtimeConfig, 'apiUrl' | 'apiKey'>,
  fetcher: Fetch = fetch,
  timeoutMs = 3_000,
): RealtimePublisher {
  async function call(method: string, params: Record<string, unknown>) {
    let response: Response
    try {
      response = await fetcher(`${config.apiUrl}/api/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-API-Key': config.apiKey },
        body: JSON.stringify(params),
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (error) {
      throw new RealtimeUnavailable(error instanceof Error ? error.name : 'réseau')
    }
    if (!response.ok) throw new RealtimeUnavailable(`HTTP ${response.status}`)
    const body = (await response.json().catch(() => ({}))) as { error?: { code?: number } }
    if (body.error) throw new RealtimeUnavailable(`code ${body.error.code ?? '?'}`)
  }
  return {
    publish: (accountId, data, idempotencyKey) =>
      call('publish', {
        channel: personalChannel(accountId),
        data,
        idempotency_key: idempotencyKey,
      }),
    disconnect: (accountId) => call('disconnect', { user: accountId }),
  }
}
