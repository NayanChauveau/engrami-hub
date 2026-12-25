/**
 * Every account's one channel: `personal:#<account id>`. The realtime server subscribes each
 * connection to it from the token's subject (docker-compose.prod.yml, service realtime): the token
 * names no channel and a client can subscribe to nothing. Same namespace in deploy/smoke_realtime.py.
 */
export const PERSONAL_NAMESPACE = 'personal'

const ACCOUNT_ID = /^[A-Za-z0-9_-]{1,128}$/

export function personalChannel(accountId: string): string {
  if (!ACCOUNT_ID.test(accountId)) throw new Error('Identifiant de compte invalide pour un canal.')
  return `${PERSONAL_NAMESPACE}:#${accountId}`
}
