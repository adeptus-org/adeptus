import { Option } from "effect"
import { describe, expect, it } from "vitest"
import type { Inspector, Journal } from "effect-router"
import { analyzeSession } from "../src/Advisor"
import { buildReproPack, parseReproPack } from "../src/ReproPack"

describe("DevTools Advisor (Screen 18)", () => {
  it("flags slow blocking loaders, repeated dom-patch passes, and loader defects", () => {
    const events: ReadonlyArray<Journal.RouterEvent> = [
      { _tag: "NavigationStarted", seq: 1, at: 1000, navigation: 1 as never, href: "/city/tokyo", kind: "push", by: "user" },
      { _tag: "LoaderEnded", seq: 2, at: 1260, route: "weather-city" as never, key: "query:weather/city:{\"slug\":\"tokyo\"}", outcome: "success", millis: 260 },
      { _tag: "RenderPhaseRecorded", seq: 0, at: 1270, phase: "dom-patch", label: "weather-city", millis: 25 },
      { _tag: "RenderPhaseRecorded", seq: 0, at: 1295, phase: "dom-patch", label: "weather-city", millis: 22 },
      { _tag: "RenderPhaseRecorded", seq: 0, at: 1320, phase: "dom-patch", label: "weather-city", millis: 20 },
      {
        _tag: "LoaderEnded",
        seq: 3,
        at: 1340,
        route: "weather-city" as never,
        key: "query:weather/air:{\"slug\":\"tokyo\"}",
        outcome: "failure",
        millis: 15,
        cause: [{ kind: "die", message: "TypeError: reading temp of undefined" }],
      },
    ]

    const findings = analyzeSession(events, null)
    expect(findings.some((f) => f.id.startsWith("slow-load:") && f.severity === "problem")).toBe(true)
    expect(findings.some((f) => f.id.startsWith("multi-dom-patch:") && f.severity === "problem")).toBe(true)
    expect(findings.some((f) => f.id.startsWith("loader-failure:") && f.title.includes("defect"))).toBe(true)
  })

  it("returns empty findings when a navigation is clean", () => {
    const events: ReadonlyArray<Journal.RouterEvent> = [
      { _tag: "NavigationStarted", seq: 1, at: 1000, navigation: 1 as never, href: "/", kind: "push", by: "initial" },
      { _tag: "CacheHit", seq: 2, at: 1002, route: "home" as never, key: "query:home:{}", stale: false },
      { _tag: "NavigationEnded", seq: 3, at: 1008, navigation: 1 as never, outcome: "committed", screen: "Ready" },
    ]
    expect(analyzeSession(events, null)).toEqual([])
  })

  it("downgrades Slow 3G simulated delays to a suggestion with real vs simulated breakdown", () => {
    const events: ReadonlyArray<Journal.RouterEvent> = [
      { _tag: "LoaderEnded", seq: 1, at: 1828, route: "weather-city" as never, key: "query:weather/city:{\"slug\":\"tokyo\"}", outcome: "success", millis: 828 },
    ]
    const snapshot = {
      href: "/city/tokyo",
      screen: "Ready",
      source: "network",
      levels: [],
      cache: [],
      rules: [{ id: "profile-network", target: "loader", match: "*", delayMillis: 800, enabled: true }],
      held: [],
      optimistic: [],
    } as unknown as Inspector.RouterInspectionSnapshot

    const findings = analyzeSession(events, snapshot)
    expect(findings).toHaveLength(1)
    expect(findings[0]?.severity).toBe("suggestion")
    expect(findings[0]?.detail).toContain("28ms")
    expect(findings[0]?.detail).toContain("+800ms")
  })
})

describe("ReproPack redaction and round-trip (Screen 20)", () => {
  it("redacts sensitive fields and parses back cleanly", () => {
    const events: ReadonlyArray<Journal.RouterEvent> = [
      {
        _tag: "LoaderEnded",
        seq: 1,
        at: 100,
        route: "profile" as never,
        key: "query:user:{}",
        outcome: "success",
        millis: 12,
        data: { name: "Ada", email: "ada@example.com", nested: { token: "secret-123", password: "pw" } },
      },
    ]
    const pack = buildReproPack({ events, snapshot: null, origin: "http://localhost:5173" })
    const raw = JSON.stringify(pack)
    expect(raw).not.toContain("ada@example.com")
    expect(raw).not.toContain("secret-123")
    expect(raw).toContain("[REDACTED]")
    const parsed = parseReproPack(raw)
    expect(Option.isSome(parsed)).toBe(true)
    expect(Option.getOrThrow(parsed).events).toHaveLength(1)
  })
})
