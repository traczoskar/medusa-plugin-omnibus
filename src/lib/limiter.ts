/**
 * Runs at most `max` jobs at a time; the rest wait in order. A job that
 * fails frees its place like one that succeeds.
 */
export function createLimiter(max: number) {
  let running = 0
  const waiting: Array<() => void> = []

  return async function limit<T>(job: () => Promise<T>): Promise<T> {
    if (running < max) {
      running += 1
    } else {
      // The job that finishes hands its place over without freeing it.
      await new Promise<void>((resolve) => waiting.push(resolve))
    }
    try {
      return await job()
    } finally {
      const next = waiting.shift()
      if (next) next()
      else running -= 1
    }
  }
}
