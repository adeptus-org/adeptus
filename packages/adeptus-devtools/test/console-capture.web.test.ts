// @vitest-environment happy-dom
import { expect, it, vi } from "vitest"
import type { ConsoleEntry } from "../src/BridgeProtocol"
import { capture } from "../src/ConsoleCapture"

it("reports errors and warnings once, even when reporting logs, and restores the console", () => {
  const base = { error: vi.fn(), warn: vi.fn() }
  const console = { ...globalThis.console, ...base }
  const reported: Array<ConsoleEntry> = []
  // Like Vite's client, the report logs an error of its own.
  const release = capture(window, console, (entry) => {
    reported.push(entry)
    console.error("[vite] send was called before connect")
  })
  console.error("Adeptus could not load route orders", new Error("boom"))
  console.warn("slow")
  expect(reported.map(({ level, source }) => `${level}:${source}`)).toEqual(["error:console", "warn:console"])
  expect(reported[0]?.message).toContain("boom")
  // Every call still reaches the console: the reported error and the two the reports logged.
  expect(base.error).toHaveBeenCalledTimes(3)
  release()
  expect(console.error).toBe(base.error)
  expect(console.warn).toBe(base.warn)
})
