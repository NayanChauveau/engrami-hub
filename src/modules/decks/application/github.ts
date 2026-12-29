// Ports of the "suggest a fix" feature towards GitHub: opening an issue through the Engrami
// GitHub App, and linking a deck (install / OAuth urls, the repositories an author may pick).
// Types and the pure configuration reader only; the `fetch` adapter lives in adapters/github.

export interface GitHubConfig {
  appId: string
  clientId: string
  clientSecret: string
  privateKey: string
  /** The App's slug, from `site.config.json`. */
  slug: string
}

export type GitHubFailure = 'gone' | 'issues_disabled' | 'unavailable'

export interface GitHubRepositoryLink {
  installation: number
  repositoryId: number
  owner: string
  name: string
}

export interface GitHubIssueInput {
  title: string
  body: string
  label: string
}

export type CreateIssueResult =
  | {
      ok: true
      number: number
      url: string
      owner: string
      name: string
      /** Only what the answer carries about the repository; never guessed. */
      details?: Partial<RepositoryDetails>
    }
  | { ok: false; error: GitHubFailure }

export interface GitHubIssues {
  createIssue(link: GitHubRepositoryLink, issue: GitHubIssueInput): Promise<CreateIssueResult>
}

/** What GitHub says about a repository, kept on the link (a later "verified publish" reuses it). */
export interface RepositoryDetails {
  /** The numeric GitHub id of the repository's owner (`owner.id`). */
  ownerId: number
  defaultBranch: string
  private: boolean
}

export interface GitHubRepository extends RepositoryDetails {
  id: number
  owner: string
  name: string
  admin: boolean
  /** The installation of the App that gives access to this repository. */
  installation: number
}

export type UserRepositoriesResult =
  { ok: true; repositories: GitHubRepository[] } | { ok: false; error: 'denied' | 'unavailable' }

export interface GitHubLinking {
  installUrl(state: string): string
  oauthUrl(state: string): string
  /**
   * The repositories the user can reach through the App. With an installation id (GitHub's
   * redirect after an installation) it must be one of the user's; without (authorization only),
   * every installation of the user's.
   */
  userRepositories(code: string, installation: number | null): Promise<UserRepositoriesResult>
}

/** The App's configuration, or null (feature off) unless all four secrets are set. */
export const githubConfig = (
  env: Readonly<Record<string, string | undefined>>,
  slug: string,
): GitHubConfig | null => {
  // A secret pasted into a store often keeps its trailing newline.
  const appId = env['DECKS_GITHUB_APP_ID']?.trim()
  const clientId = env['DECKS_GITHUB_APP_CLIENT_ID']?.trim()
  const clientSecret = env['DECKS_GITHUB_APP_CLIENT_SECRET']?.trim()
  const privateKey = env['DECKS_GITHUB_APP_PRIVATE_KEY']?.trim()
  if (!appId || !clientId || !clientSecret || !privateKey) return null
  // A PEM kept on one line in a secret store carries literal "\n".
  return { appId, clientId, clientSecret, privateKey: privateKey.replace(/\\n/g, '\n'), slug }
}
