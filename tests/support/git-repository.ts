// A throwaway git repository for the tests of the repository's tools (release, migrations, disk).
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

export interface Repository {
  /** The repository's folder (its real path: macOS's /var is /private/var). */
  dir: string
  git: (...args: string[]) => string
  /** Writes files (path → content) in the repository, relative to its folder. */
  write: (files: Record<string, string>) => void
  /** Writes files, then commits everything. */
  commit: (message: string, files?: Record<string, string>) => void
  cleanup: () => void
}

/**
 * Git as on a CI runner, whatever the machine: a fixed identity for commits and merges, and none of
 * the machine's git config (a global identity, hooks or signing would hide a missing one).
 */
export const gitEnv = (): NodeJS.ProcessEnv => ({
  ...process.env,
  GIT_AUTHOR_NAME: 'Automate',
  GIT_AUTHOR_EMAIL: 'automate@exemple.test',
  GIT_COMMITTER_NAME: 'Automate',
  GIT_COMMITTER_EMAIL: 'automate@exemple.test',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
})

export function repository(): Repository {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'depot-')))
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: gitEnv(),
    })
  const write = (files: Record<string, string>) => {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true })
      writeFileSync(join(dir, path), content)
    }
  }
  git('init', '-q', '-b', 'main')
  git('config', 'user.name', 'Automate')
  git('config', 'user.email', 'automate@exemple.test')
  return {
    dir,
    git,
    write,
    commit: (message, files = {}) => {
      write(files)
      git('add', '-A')
      git('commit', '-q', '--allow-empty', '-m', message)
    },
    cleanup: () => {
      rmSync(dir, { recursive: true, force: true })
    },
  }
}
