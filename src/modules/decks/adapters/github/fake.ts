import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import type {
  CreateIssueResult,
  GitHubIssueInput,
  GitHubIssues,
  GitHubLinking,
  GitHubRepositoryLink,
  UserRepositoriesResult,
} from '../../application/github'

export interface FakeGitHub extends GitHubIssues, GitHubLinking {
  /** The issues created so far, in order. */
  issues: { link: GitHubRepositoryLink; issue: GitHubIssueInput; number: number }[]
  /** Forces the next answers (until set again): a failure for issues, a listing for the picker. */
  set(outcomes: { createIssue?: CreateIssueResult; repositories?: UserRepositoriesResult }): void
}

/** In-memory GitHub for tests and e2e: no network, nothing from Next or Payload. */
export const fakeGitHub = (): FakeGitHub => {
  let createIssueOutcome: CreateIssueResult | null = null
  let repositories: UserRepositoriesResult = { ok: true, repositories: [] }
  const issues: FakeGitHub['issues'] = []
  return {
    issues,
    set(outcomes) {
      if (outcomes.createIssue) createIssueOutcome = outcomes.createIssue
      if (outcomes.repositories) repositories = outcomes.repositories
    },
    installUrl: (state) => `https://github.test/apps/engrami/installations/new?state=${state}`,
    oauthUrl: (state) => `https://github.test/login/oauth/authorize?state=${state}`,
    createIssue(link, issue) {
      if (createIssueOutcome && !createIssueOutcome.ok) return Promise.resolve(createIssueOutcome)
      const number = issues.length + 1
      issues.push({ link, issue, number })
      return Promise.resolve(
        createIssueOutcome ?? {
          ok: true,
          number,
          url: `https://github.com/${link.owner}/${link.name}/issues/${number}`,
          owner: link.owner,
          name: link.name,
        },
      )
    },
    // As GitHub: an installation the user does not have is denied; none given lists them all.
    userRepositories(_code, installation) {
      if (!repositories.ok || installation === null) return Promise.resolve(repositories)
      const mine = repositories.repositories.filter((one) => one.installation === installation)
      return Promise.resolve(
        mine.length === 0 && repositories.repositories.length > 0
          ? { ok: false, error: 'denied' }
          : { ok: true, repositories: mine },
      )
    },
  }
}

/**
 * The file where the browser journeys read what the fake GitHub holds (the issues, as JSON). Set by
 * tests/run.mjs alone, for its development server; never in production, whatever the environment
 * says, and never beside real credentials (composition.ts picks the fake only without them).
 */
export const fakeGitHubFile = (environment: Record<string, string | undefined>): string | null => {
  const file = environment['ENGRAMI_FAKE_GITHUB_FILE']?.trim()
  if (!file || environment['NODE_ENV'] === 'production') return null
  return file
}

/** What the fake lists for an author: one repository they administer, of installation 1. */
export const FAKE_REPOSITORY = {
  id: 4242,
  owner: 'demo-author',
  name: 'demo-deck',
  ownerId: 777,
  defaultBranch: 'main',
  private: false,
  admin: true,
}

/**
 * The fake GitHub of the browser journeys: `fakeGitHub()` with its install and authorization
 * addresses pointing straight back at the hub's callback (a fake code and installation), its one
 * repository, and the issues it holds written to `file` after each one (the server and the test
 * do not share memory).
 */
export const fileGitHub = (file: string, origin: string): GitHubIssues & GitHubLinking => {
  const fake = fakeGitHub()
  fake.set({
    repositories: { ok: true, repositories: [{ ...FAKE_REPOSITORY, installation: 1 }] },
  })
  const back = (state: string, installation: boolean) =>
    `${origin.replace(/\/+$/, '')}/api/decks/github/callback?code=fake-code&state=${encodeURIComponent(state)}${
      installation ? '&installation_id=1' : ''
    }`
  return {
    installUrl: (state) => back(state, true),
    oauthUrl: (state) => back(state, false),
    userRepositories: (code, installation) => fake.userRepositories(code, installation),
    // The file is the state (a new instance per request, and the route handlers and the server
    // actions may not share modules): read, append, write.
    createIssue(link, issue) {
      const held = existsSync(file)
        ? (JSON.parse(readFileSync(file, 'utf8')) as FakeGitHub['issues'])
        : []
      const number = held.length + 1
      writeFileSync(file, JSON.stringify([...held, { link, issue, number }], null, 2))
      return Promise.resolve({
        ok: true,
        number,
        url: `https://github.com/${link.owner}/${link.name}/issues/${number}`,
        owner: link.owner,
        name: link.name,
      })
    },
  }
}
