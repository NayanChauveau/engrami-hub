import { installClientErrorTracking } from './core/errors/browser'

// Runs before hydration (Next.js instrumentation-client). Cheap: it only reads a meta tag and adds
// two listeners; the tracker itself loads on the first error (src/core/errors/browser.ts).
try {
  installClientErrorTracking()
} catch {
  // Never stop the page for the tracker.
}
