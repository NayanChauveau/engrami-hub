# Mandatory validation before commit and push

- Never create a commit without the user's explicit validation for that action.
- Never push to a remote repository without the user's explicit validation for that action.
- A request to implement, a "go" or a general permission to work is not permission to commit or to push.
- Prepare the changes and the checks, then ask for validation before any commit or push. A commit validation is not a push validation.
- This rule applies to every agent working on this repository, without exception.

# Tests while working: the fast loop

- During development, run only `pnpm test:unit` and the groups affected by the change (`pnpm test --group=<group>`, see `TESTING.md`): about one minute.
- The full suite `pnpm test` runs only once, just before asking for permission to commit or to push, and not after each fix.
- The Lighthouse budget (`--group=performance`) is run locally only if the change affects the look or the weight of the pages; the CI measures it every night (`performance.yml`).

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Production infrastructure: through CI only

- Never change the VPS manually, nor its files, containers, volumes, networks or services, not even for a test.
- All configuration and every deployment operation on the VPS must be defined in this repository and run by GitHub Actions.
- Explicit exception: DNS is managed manually by the user at their provider. No DNS API token and no automatic zone change in the CI.
- Run tests locally or in CI; any audits of the VPS stay strictly read-only.
- Preserve the existing services (the other sites on the VPS) and the persistent data. Never delete production volumes in a deployment script.
- Permission to develop a step is not permission to commit, to push or to start a deployment.
