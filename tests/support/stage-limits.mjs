/** How long tests/run.mjs lets a stage run before stopping it. */
export const STAGE_TIMEOUT_MS = 3 * 60_000

/**
 * The unit tests with their coverage (scripts/coverage-floor.mjs): over 3 minutes on GitHub's
 * 4-core runner, where the static job allows 20 (tests/stage-limits.test.ts). A workspace's
 * `check` (an app, a package) runs its own unit tests with coverage: the same limit. A limit
 * catches a stage that hangs, never a slow machine.
 */
export const UNIT_STAGE_TIMEOUT_MS = 12 * 60_000

/**
 * How many times longer tests/run.mjs waits before stopping a stage or giving up on the server:
 * TEST_PATIENCE, set by `pnpm test --comme-ci` (tests/support/comme-ci.mjs), which slows every
 * process down on purpose and repeats the journeys. Without it, or with anything but a number
 * above 1, the factor is 1: the limits stay exactly as they are (tests/stage-limits.test.ts).
 * @param {Record<string, string | undefined>} env
 */
export function stagePatience(env) {
  const factor = Number(env['TEST_PATIENCE'])
  return Number.isFinite(factor) && factor > 1 ? factor : 1
}
