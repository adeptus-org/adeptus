import { serverModule, type ServerEntry } from "../host/Dispatch"

interface Owner {
  readonly dispose: NonNullable<ServerEntry["dispose"]>
  readers: number
}

/** Vite may replace a module between two requests. The disposer identifies the
 * services they share, including when only the render export was replaced.
 * Hold a reader through the response pipeline, including disconnect cleanup. */
export function entryHost(load: () => Promise<unknown>, report: (error: unknown) => void) {
  let current: Owner | undefined
  let loading: Promise<ServerEntry> | undefined
  let closing: Promise<void> | undefined
  const jobs = new Set<Promise<void>>()

  const track = async (job: Promise<void>) => {
    jobs.add(job)
    try {
      await job
    } finally {
      jobs.delete(job)
    }
  }

  const retire = (owner: Owner | undefined) => {
    if (owner && owner !== current && owner.readers === 0) {
      void track(Promise.resolve().then(owner.dispose)).catch(report)
    }
  }

  const run = async (serve: (entry: ServerEntry) => Promise<void>) => {
    // Coalesce overlapping imports so a slower, older load cannot replace a new one.
    loading ??= load().then(serverModule).finally(() => { loading = undefined })
    const entry = await loading
    const before = current
    if (before?.dispose !== entry.dispose) {
      current = entry.dispose && { dispose: entry.dispose, readers: 0 }
      retire(before)
    }
    const owner = current
    if (owner) owner.readers++
    try {
      await serve(entry)
    } finally {
      if (owner) owner.readers--
      retire(owner)
    }
  }

  const drain = async () => {
    // A request still loading its module can in turn retire another generation.
    while (jobs.size > 0) await Promise.allSettled(jobs)
    await current?.dispose()
    current = undefined
  }

  return {
    use(serve: (entry: ServerEntry) => Promise<void>) {
      if (closing) return Promise.reject(new Error("Server entry has closed"))
      return track(run(serve))
    },
    close: () => closing ??= drain(),
  }
}
