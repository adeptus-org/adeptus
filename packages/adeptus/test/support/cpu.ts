// What a piece of synchronous work costs, measured as the CPU time of the thread that
// runs it: other processes on a busy machine take wall time from the test, not this.

/** Milliseconds of this thread's CPU time `work` took. */
export const cpuMillis = (work: () => void): number => {
  const start = process.threadCpuUsage()
  work()
  const { user, system } = process.threadCpuUsage(start)
  return (user + system) / 1000
}

/** The least of `runs` measures: the work itself, less what else the thread did. */
export const leastOf = (runs: number, measure: () => number): number =>
  Math.min(...Array.from({ length: runs }, measure))
