/**
 * A counting semaphore in memory: at most `max` permits held at once. `acquire(weight)` takes
 * `weight` permits (1 by default, at most `max`) and resolves with a release function (safe to
 * call more than once), or with `null` when they did not free up within `waitMs`. Waiters are
 * served in order: a heavy waiter at the head is not overtaken by light ones, so it cannot starve.
 * Per process, like the publish rate limit.
 */
export function semaphore(options: { max: number; waitMs: number }) {
  let active = 0
  const waiting: { weight: number; grant: (release: () => void) => void }[] = []

  /** The permits go straight to the waiters at the head of the queue, in order. */
  const drain = () => {
    for (let next = waiting[0]; next && active + next.weight <= options.max; next = waiting[0]) {
      waiting.shift()
      active += next.weight
      next.grant(holder(next.weight))
    }
  }
  const holder = (weight: number) => {
    let released = false
    return () => {
      if (released) return
      released = true
      active -= weight
      drain()
    }
  }

  return {
    acquire(weight = 1): Promise<(() => void) | null> {
      if (!Number.isInteger(weight) || weight < 1 || weight > options.max)
        throw new RangeError(`semaphore weight ${String(weight)} is not in 1..${options.max}`)
      if (waiting.length === 0 && active + weight <= options.max) {
        active += weight
        return Promise.resolve(holder(weight))
      }
      return new Promise((resolve) => {
        const entry = {
          weight,
          grant: (release: () => void) => {
            clearTimeout(timer)
            resolve(release)
          },
        }
        const timer = setTimeout(() => {
          const index = waiting.indexOf(entry)
          if (index !== -1) waiting.splice(index, 1)
          resolve(null)
          // A heavy waiter that gave up may have been the only one holding the others back.
          drain()
        }, options.waitMs)
        waiting.push(entry)
      })
    },
    /** Permits held and waiters, for tests. */
    state: () => ({ active, waiting: waiting.length }),
  }
}
