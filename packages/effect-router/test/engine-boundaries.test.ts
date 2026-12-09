// The router's engine is made of pieces that are services: each reads what it needs
// from its requirements and is built by its layer. Only the composition roots build
// them (`Router.make`, and `Navigations` for its own capabilities): any other module
// names a piece by its tag, never by how it is made, so a piece can be taken out,
// added or replaced (a test provides another) without touching the ones that use it.
// And none of them is the package's: no entry point exports an engine service.
// One session's cache is made the same way, put together in `Generation.open` only,
// and so is the browser's history listener, in `Listener.listen` only.
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Context } from "effect"
import { describe, expect, it } from "vitest"
import { ScreenState } from "../src/core/router/screen/Screens"
import { SessionEntries } from "../src/cache/session/Entries"
import { HeldAttempts } from "../src/navigation/browser/Attempts"
import { breaches, declaredKeys, exportedKeys, piecesIn, src } from "./support/boundaries"

describe("the router's engine", () => {
  const engine = join(src, "core/router")
  const pieces = piecesIn(engine)
  /** The only modules that build engine pieces. */
  const roots = new Set([join(engine, "Router.ts"), join(engine, "navigation/Navigations.ts")])

  it("knows the engine's pieces", () => {
    expect(pieces.size).toBeGreaterThan(25)
    expect(pieces.has(join(engine, "resources/Resources.ts"))).toBe(true)
    expect(pieces.has(join(engine, "navigation/Commits.ts"))).toBe(true)
    // What the export check looks for: a tag, by its key.
    expect(Context.isKey(ScreenState) && ScreenState.key).toBe("effect-router/router/ScreenState")
  })

  it("builds every piece of the engine only in its composition roots", () => {
    expect(breaches(pieces, roots, new Set(["make", "layer", "firstLayer", "guarding", "registryLayer"]))).toEqual([])
  })

  it("exports no engine service from any entry point of the package", async () => {
    expect(await exportedKeys("effect-router/router/")).toEqual([])
  })

  it("names every engine service once, under the engine's own prefix", async () => {
    const keys = await declaredKeys(pieces)
    expect(keys.length).toBeGreaterThanOrEqual(pieces.size)
    expect(keys.filter((key) => !key.startsWith("effect-router/router/"))).toEqual([])
    expect(new Set(keys).size).toBe(keys.length)
  })
})

describe("a session's cache", () => {
  const session = join(src, "cache/session")
  const pieces = new Set([...piecesIn(session), join(src, "cache/Persistence.ts")])
  const roots = new Set([join(session, "Generation.ts")])

  it("knows the session's pieces", () => {
    expect(pieces.size).toBeGreaterThanOrEqual(9)
    expect(pieces.has(join(session, "Mutations.ts"))).toBe(true)
    expect(Context.isKey(SessionEntries) && SessionEntries.key).toBe("effect-router/cache/SessionEntries")
  })

  it("builds every piece of a session only where the session is opened", () => {
    expect(breaches(pieces, roots, new Set(["make", "layer", "open"]))).toEqual([])
  })

  it("exports no session service from any entry point of the package", async () => {
    expect(await exportedKeys("effect-router/cache/")).toEqual([])
  })

  it("names every session service once, under the cache's own prefix", async () => {
    const keys = await declaredKeys(pieces)
    expect(keys.filter((key) => !key.startsWith("effect-router/cache/"))).toEqual([])
    expect(new Set(keys).size).toBe(keys.length)
  })
})

describe("the history listener", () => {
  const browser = join(src, "navigation/browser")
  const prefix = "effect-router/navigation/browser/"
  /** Its pieces: the public `BrowserMode`, which lives in the same folder, is not one. */
  const pieces = new Set([...piecesIn(browser)].filter((file) => readFileSync(file, "utf8").includes(`"${prefix}`)))
  const roots = new Set([join(browser, "Listener.ts")])

  it("knows the listener's pieces", () => {
    expect(pieces.size).toBeGreaterThanOrEqual(6)
    expect(pieces.has(join(browser, "Native.ts"))).toBe(true)
    expect(pieces.has(join(browser, "BrowserMode.ts"))).toBe(false)
    expect(Context.isKey(HeldAttempts) && HeldAttempts.key).toBe("effect-router/navigation/browser/HeldAttempts")
  })

  it("builds every piece of the listener only where it listens", () => {
    expect(breaches(pieces, roots, new Set(["make", "layer", "runnerLayer", "positionsFor"]))).toEqual([])
  })

  it("exports no listener service from any entry point of the package", async () => {
    expect(await exportedKeys(prefix)).toEqual([])
  })

  it("names every listener service once, under the listener's own prefix", async () => {
    const keys = await declaredKeys(pieces)
    expect(keys.filter((key) => !key.startsWith(prefix))).toEqual([])
    expect(new Set(keys).size).toBe(keys.length)
  })
})
