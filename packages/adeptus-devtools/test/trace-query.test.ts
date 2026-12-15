import { describe, expect, it } from "vitest"
import { readTrace } from "../src/Queries"
import { createBridgeStore } from "../src/vite/BridgeSessions"

const navigations = (count: number) => {
  const store = createBridgeStore({ maxEvents: 5_000 })
  for (let n = 1; n <= count; n++) {
    const at = n * 100
    const route = n % 2 === 0 ? "even" : "odd"
    const key = `query:${route}:{"n":${n}}`
    store.pushEvent({
      _tag: "NavigationStarted",
      seq: 4 * n,
      at,
      navigation: n,
      href: `/${route}/${n}`,
      kind: "push",
      by: "user",
    })
    store.pushEvent({ _tag: "LoaderStarted", seq: 4 * n + 1, at: at + 1, route, key })
    store.pushEvent({
      _tag: "LoaderEnded",
      seq: 4 * n + 2,
      at: at + 20,
      route,
      key,
      outcome: n === 7 ? "failure" : "success",
      millis: 19,
    })
    store.pushEvent({
      _tag: "NavigationEnded",
      seq: 4 * n + 3,
      at: at + 22,
      navigation: n,
      outcome: n === 7 ? "failed" : "committed",
      screen: n === 7 ? "Failed" : "Ready",
    })
  }
  return store
}

describe("get_trace", () => {
  it("reads the latest 50 events by default, with spans that point at them instead of copying them", () => {
    const store = navigations(200)
    const trace = readTrace(store, {})
    expect(trace).toMatchObject({ count: 50, more: true, cursor: 800 })
    if (!("spans" in trace)) throw new Error("Expected the detail view")
    expect(trace.spans.every((span) => !("raw" in span) && span.events.every((index) => index < 50))).toBe(true)
    expect(JSON.stringify(trace).length).toBeLessThan(25_000)
  })

  it("filters by navigation, tag, route and origin, and pages from a cursor", () => {
    const store = navigations(20)
    expect(readTrace(store, { navigation: 7 })).toMatchObject({ count: 2 })
    const ends = readTrace(store, { tags: ["NavigationEnded"], limit: 5, cursor: 0 })
    expect(ends).toMatchObject({ count: 5, more: true, cursor: 20 })
    expect(readTrace(store, { tags: ["NavigationEnded"], limit: 5, cursor: ends.cursor })).toMatchObject({
      count: 5,
      cursor: 40,
    })
    expect(readTrace(store, { route: "even", tags: ["LoaderEnded"] })).toMatchObject({ count: 10 })
    expect(readTrace(store, { origin: "server" })).toMatchObject({ count: 0 })
  })

  it("summarizes navigations and failures in a few hundred bytes per navigation", () => {
    const summary = readTrace(navigations(10), { view: "summary" })
    expect(summary).toMatchObject({
      count: 40,
      byTag: { NavigationStarted: 10, LoaderEnded: 10 },
      navigations: expect.arrayContaining([
        { navigation: 7, origin: "client", href: "/odd/7", kind: "push", outcome: "failed", screen: "Failed", ms: 22 },
      ]),
      failures: [
        { _tag: "LoaderEnded", outcome: "failure" },
        { _tag: "NavigationEnded", outcome: "failed" },
      ],
    })
    expect(summary).not.toHaveProperty("events")
  })
})
