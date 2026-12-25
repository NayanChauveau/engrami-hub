import { createPrivateKey, type KeyObject } from 'node:crypto'

/**
 * The realtime server (deploy.realtime of site.config.json; README.md of this folder), as the web
 * sees it: where the apps connect, where the web publishes, the publish API key and the key the
 * connection tokens are signed with. Null when any of them is missing (local without the server,
 * tests): then nothing is published and the token route answers `realtime_off`.
 */
export interface RealtimeConfig {
  /** The WebSocket address handed to the apps (wss://<host>/connection/websocket). */
  publicUrl: string
  /** The publish API, on the internal network only (http://realtime:9000). */
  apiUrl: string
  apiKey: string
  /** ES256 (P-256): the server only holds the public key, so it can never sign a token. */
  privateKey: KeyObject
}

type Env = Readonly<Record<string, string | undefined>>

/** The private key: a PEM, or the base64 of a PEM on one line (deploy/release.py gives the latter). */
function privateKeyOf(value: string): KeyObject {
  const text = value.trim().startsWith('-----BEGIN')
    ? value
    : Buffer.from(value.trim(), 'base64').toString('utf8')
  const key = createPrivateKey(text)
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1')
    throw new Error('REALTIME_TOKEN_PRIVATE_KEY : clé EC P-256 attendue (ES256).')
  return key
}

export function realtimeConfig(env: Env = process.env): RealtimeConfig | null {
  const publicUrl = env['REALTIME_PUBLIC_URL']?.trim()
  const apiUrl = env['REALTIME_API_URL']?.trim()
  const apiKey = env['REALTIME_API_KEY']?.trim()
  const privateKey = env['REALTIME_TOKEN_PRIVATE_KEY']?.trim()
  if (!publicUrl || !apiUrl || !apiKey || !privateKey) return null
  if (!/^wss?:\/\//.test(publicUrl))
    throw new Error('REALTIME_PUBLIC_URL : ws:// ou wss:// attendu.')
  if (!/^https?:\/\//.test(apiUrl))
    throw new Error('REALTIME_API_URL : http:// ou https:// attendu.')
  return {
    publicUrl,
    apiUrl: apiUrl.replace(/\/+$/, ''),
    apiKey,
    privateKey: privateKeyOf(privateKey),
  }
}
