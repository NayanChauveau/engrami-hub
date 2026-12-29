import { createSign } from 'node:crypto'
import type {
  CreateIssueResult,
  GitHubConfig,
  GitHubIssues,
  GitHubLinking,
  GitHubRepository,
  RepositoryDetails,
  UserRepositoriesResult,
} from '../../application/github'

const API = 'https://api.github.com'
const TIMEOUT_MS = 10_000
const PAGE_SIZE = 100
const MAX_PAGES = 10

const apiHeaders = (token: string): Record<string, string> => ({
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  Authorization: `Bearer ${token}`,
})

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')

/** The App's JWT: RS256, issued 60 s in the past (clock drift), valid 9 minutes. */
const appJwt = (config: GitHubConfig): string => {
  const now = Math.floor(Date.now() / 1000)
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
    iss: config.appId,
    iat: now - 60,
    exp: now + 9 * 60,
  })}`
  const signature = createSign('RSA-SHA256').update(unsigned).sign(config.privateKey)
  return `${unsigned}.${signature.toString('base64url')}`
}

// Nothing here logs a token, a secret or a response body.
export const githubApp = (
  config: GitHubConfig,
  fetchImpl: typeof fetch = fetch,
): GitHubIssues & GitHubLinking => {
  const send = (url: string, init: RequestInit) =>
    fetchImpl(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) })

  const post = (url: string, token: string, body: unknown) =>
    send(url, {
      method: 'POST',
      headers: { ...apiHeaders(token), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })

  return {
    installUrl: (state) =>
      `https://github.com/apps/${config.slug}/installations/new?state=${encodeURIComponent(state)}`,
    oauthUrl: (state) =>
      `https://github.com/login/oauth/authorize?client_id=${encodeURIComponent(config.clientId)}&state=${encodeURIComponent(state)}`,

    async createIssue(link, issue): Promise<CreateIssueResult> {
      try {
        const tokenResponse = await post(
          `${API}/app/installations/${link.installation}/access_tokens`,
          appJwt(config),
          { repository_ids: [link.repositoryId], permissions: { issues: 'write' } },
        )
        if (tokenResponse.status === 404 || tokenResponse.status === 422)
          return { ok: false, error: 'gone' }
        if (!tokenResponse.ok) return { ok: false, error: 'unavailable' }
        const token = ((await tokenResponse.json()) as { token?: string }).token
        if (!token) return { ok: false, error: 'unavailable' }

        const url = `${API}/repos/${encodeURIComponent(link.owner)}/${encodeURIComponent(link.name)}/issues`
        let response = await post(url, token, {
          title: issue.title,
          body: issue.body,
          labels: [issue.label],
        })
        // The label may be missing and not creatable: the issue matters more than its label.
        // Any other 422 is not about the label: a second POST would fail the same way.
        if (response.status === 422) {
          const refused = await response
            .clone()
            .text()
            .catch(() => '')
          if (/\blabels\b/.test(refused)) {
            response = await post(url, token, { title: issue.title, body: issue.body })
          }
        }
        if (response.status === 404) return { ok: false, error: 'gone' }
        if (response.status === 410) return { ok: false, error: 'issues_disabled' }
        if (!response.ok) return { ok: false, error: 'unavailable' }
        // From here the issue exists: any 2xx is a success, whatever the body looks like (a
        // failure answer would make the caller retry and duplicate the issue).
        const created = (await response.json().catch(() => ({}))) as {
          number?: unknown
          html_url?: unknown
          repository?: { owner?: { id?: unknown }; default_branch?: unknown; private?: unknown }
        }
        const htmlUrl = typeof created.html_url === 'string' ? created.html_url : ''
        // The issue's own url carries the repository's current owner and name (it may be renamed).
        const match = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/issues\/\d+$/.exec(htmlUrl)
        // The answer rarely carries the repository object: keep only what it does say.
        const details: Partial<RepositoryDetails> = {}
        const found = created.repository
        if (typeof found?.owner?.id === 'number') details.ownerId = found.owner.id
        if (typeof found?.default_branch === 'string' && found.default_branch)
          details.defaultBranch = found.default_branch
        if (typeof found?.private === 'boolean') details.private = found.private
        return {
          ok: true,
          ...(Object.keys(details).length > 0 ? { details } : {}),
          number: typeof created.number === 'number' ? created.number : 0,
          url: htmlUrl || `https://github.com/${link.owner}/${link.name}/issues`,
          owner: match?.[1] ?? link.owner,
          name: match?.[2] ?? link.name,
        }
      } catch {
        return { ok: false, error: 'unavailable' }
      }
    },

    async userRepositories(code, installation): Promise<UserRepositoriesResult> {
      try {
        const exchange = await send('https://github.com/login/oauth/access_token', {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            client_id: config.clientId,
            client_secret: config.clientSecret,
            code,
          }),
        })
        if (!exchange.ok) return { ok: false, error: 'unavailable' }
        const granted = (await exchange.json()) as { access_token?: string; error?: string }
        if (granted.error || !granted.access_token) return { ok: false, error: 'denied' }
        const token = granted.access_token

        const get = (path: string) => send(`${API}${path}`, { headers: apiHeaders(token) })

        // The user token only sees the installations of this App.
        const known: number[] = []
        for (let page = 1; page <= MAX_PAGES; page++) {
          const response = await get(`/user/installations?per_page=${PAGE_SIZE}&page=${page}`)
          if (!response.ok) return { ok: false, error: 'unavailable' }
          const batch =
            ((await response.json()) as { installations?: { id: number }[] }).installations ?? []
          known.push(...batch.map((entry) => entry.id))
          if (batch.length < PAGE_SIZE) break
        }
        if (installation !== null && !known.includes(installation))
          return { ok: false, error: 'denied' }
        const targets = installation === null ? known : [installation]

        const repositories: GitHubRepository[] = []
        for (const target of targets) {
          for (let page = 1; page <= MAX_PAGES; page++) {
            const response = await get(
              `/user/installations/${target}/repositories?per_page=${PAGE_SIZE}&page=${page}`,
            )
            if (!response.ok) return { ok: false, error: 'unavailable' }
            const batch =
              (
                (await response.json()) as {
                  repositories?: {
                    id: number
                    name: string
                    owner: { login: string; id: number }
                    default_branch: string
                    private: boolean
                    permissions?: { admin?: boolean }
                  }[]
                }
              ).repositories ?? []
            for (const entry of batch) {
              repositories.push({
                id: entry.id,
                owner: entry.owner.login,
                ownerId: entry.owner.id,
                name: entry.name,
                defaultBranch: entry.default_branch,
                private: entry.private,
                admin: entry.permissions?.admin === true,
                installation: target,
              })
            }
            if (batch.length < PAGE_SIZE) break
          }
        }
        return { ok: true, repositories }
      } catch {
        return { ok: false, error: 'unavailable' }
      }
    },
  }
}
