import type { ConsoleEntry } from "./BridgeProtocol"

const maxMessage = 2_000

const describe = (value: unknown): string => {
  if (typeof value === "string") return value
  if (value instanceof Error) return value.stack ?? `${value.name}: ${value.message}`
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

const message = (values: ReadonlyArray<unknown>) => {
  const text = values.map(describe).join(" ")
  return text.length > maxMessage ? text.slice(0, maxMessage - 1) + "…" : text
}

type Level = ConsoleEntry["level"]

/**
 * Reports what the page says went wrong, for as long as it is installed: uncaught
 * errors, rejected promises nobody handled, and console.error and console.warn calls,
 * which still reach the console as before. Returns what uninstalls it.
 */
export const capture = (view: Window, console: Console, report: (entry: ConsoleEntry) => void): (() => void) => {
  // Console entries use the page timeline, relative to the start of this document.
  const now = () => view.performance.now()
  // Reporting can itself log: Vite's client logs a message it cannot send yet. What
  // is logged while reporting is not reported, or each report would cause another.
  // This covers what is logged before `report` returns; Vite logs a send that failed
  // on a closed socket later, and the bridge sends nothing while it is closed.
  let reporting = false
  const reportOnce = (entry: ConsoleEntry) => {
    if (reporting) return
    reporting = true
    try {
      report(entry)
    } finally {
      reporting = false
    }
  }
  const original: Record<Level, (...values: Array<unknown>) => void> = { error: console.error, warn: console.warn }
  const wrapped: Record<Level, (...values: Array<unknown>) => void> = {
    error: (...values) => {
      original.error.apply(console, values)
      reportOnce({ at: now(), level: "error", source: "console", message: message(values) })
    },
    warn: (...values) => {
      original.warn.apply(console, values)
      reportOnce({ at: now(), level: "warn", source: "console", message: message(values) })
    },
  }
  const onError = (event: ErrorEvent) =>
    reportOnce({ at: now(), level: "error", source: "uncaught", message: message([event.error ?? event.message]) })
  const onRejection = (event: PromiseRejectionEvent) =>
    reportOnce({ at: now(), level: "error", source: "rejection", message: message([event.reason]) })
  console.error = wrapped.error
  console.warn = wrapped.warn
  view.addEventListener("error", onError)
  view.addEventListener("unhandledrejection", onRejection)
  return () => {
    view.removeEventListener("error", onError)
    view.removeEventListener("unhandledrejection", onRejection)
    // Another tool may have wrapped them after us: leave its wrapper in place.
    if (console.error === wrapped.error) console.error = original.error
    if (console.warn === wrapped.warn) console.warn = original.warn
  }
}
