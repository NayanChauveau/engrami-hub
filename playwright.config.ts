import { defineConfig, devices } from '@playwright/test'

// Started by tests/run.mjs against an isolated server; E2E_ORIGIN is never a shared or production URL.
const origin = process.env['E2E_ORIGIN']
if (!origin)
  throw new Error('E2E_ORIGIN est requis : lancer les tests navigateur avec `pnpm test`.')
const ci = Boolean(process.env['CI'])

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1,
  // In CI only, one retry: a test that fails then passes is « flaky », shown in the job summary
  // and as an annotation (tests/support/ci-reporter.mjs), then listed in tests/INSTABLES.md by
  // `pnpm test --instables`. Never here: `pnpm test --comme-ci` is where a journey proves itself.
  retries: ci ? 1 : 0,
  timeout: 90_000,
  // The isolated dev server compiles each route on first use; CI runners need more than the 5 s default.
  expect: { timeout: 20_000 },
  // In CI, and for the flaky-test detector's history of a local run (E2E_RESULTS_FILE, tests/run.mjs).
  reporter:
    ci || process.env['E2E_RESULTS_FILE']
      ? [['list'], ['./tests/support/ci-reporter.mjs']]
      : [['list']],
  outputDir: process.env['E2E_OUTPUT_DIR'] || 'test-results',
  use: {
    baseURL: origin,
    locale: 'fr-FR',
    // The same clock for the browser on a Mac in Paris and on a UTC runner (E2E_TIMEZONE to change).
    timezoneId: process.env['E2E_TIMEZONE'] || 'Europe/Paris',
    // In CI, what a failure leaves for the job's artifact (ci.yml): the trace of a test's retry,
    // that is of a test that failed once, and a screenshot of each failure. Off here: speed.
    trace: ci ? 'on-first-retry' : 'off',
    screenshot: ci ? 'only-on-failure' : 'off',
    video: 'off',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
})
