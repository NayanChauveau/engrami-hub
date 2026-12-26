import { timeoutManager } from '@tanstack/react-query'

// The cache forgets unused answers after a few minutes: in tests, that timer must not keep Node
// running once the tests are done. Imported before any cache is made.
timeoutManager.setTimeoutProvider({
  setTimeout: (callback, delay) => setTimeout(callback, delay).unref(),
  clearTimeout: (id) => {
    clearTimeout(id)
  },
  setInterval: (callback, delay) => setInterval(callback, delay).unref(),
  clearInterval: (id) => {
    clearInterval(id)
  },
})
