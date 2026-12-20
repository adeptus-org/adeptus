import { Effect, Option, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { NavigationId, ScreenId, type Inspector, type Journal } from "@adeptus/core"
import { Store } from "@adeptus/core/advanced"
import { analyzeSession } from "../src/Advisor"
import { TabSummary } from "../src/ChannelProtocol"
import {
  buildReproPack,
  decodeReproPack,
  fromRules,
  InvalidReproPack,
  parseReproPack,
  toRules,
  type RedactionRule,
} from "../src/ReproPack"

const decodeSummary = Schema.decodeUnknownSync(Schema.toCodecJson(TabSummary))
const summaryOf = (redact: ReadonlyArray<RedactionRule>): TabSummary => ({
  tabId: "tab-1",
  title: "App",
  href: "/",
  origin: "http://localhost:5173",
  focused: true,
  failures: 0,
  heldCount: 0,
  eventCount: 0,
  lastSeen: 0,
  redact,
})

describe("DevTools Advisor (Screen 18)", () => {
  it("flags slow loaders and defects without guessing what legacy draw timings did", () => {
    const events: ReadonlyArray<Journal.RouterEvent> = [
      {
        _tag: "NavigationStarted",
        seq: 1,
        at: 1000,
        navigation: NavigationId.make(1),
        href: "/city/tokyo",
        kind: "push",
        by: "user",
      },
      {
        _tag: "LoaderEnded",
        seq: 2,
        at: 1260,
        route: "weather-city",
        key: Store.DataKey.make('query:weather/city:{"slug":"tokyo"}'),
        outcome: "success",
        millis: 260,
      },
      { _tag: "RenderPhaseRecorded", seq: 0, at: 1270, phase: "dom-patch", label: "weather-city", millis: 25 },
      { _tag: "RenderPhaseRecorded", seq: 0, at: 1295, phase: "dom-patch", label: "weather-city", millis: 22 },
      { _tag: "RenderPhaseRecorded", seq: 0, at: 1320, phase: "dom-patch", label: "weather-city", millis: 20 },
      {
        _tag: "LoaderEnded",
        seq: 3,
        at: 1340,
        route: "weather-city",
        key: Store.DataKey.make('query:weather/air:{"slug":"tokyo"}'),
        outcome: "failure",
        millis: 15,
        cause: [{ kind: "die", message: "TypeError: reading temp of undefined" }],
      },
    ]

    const findings = analyzeSession(events, null)
    expect(findings.some((f) => f.id.startsWith("slow-load:") && f.severity === "problem")).toBe(true)
    expect(findings.some((f) => f.id.startsWith("multi-dom-patch:"))).toBe(false)
    expect(findings.some((f) => f.gain.includes("8ms"))).toBe(false)
    expect(findings.some((f) => f.id.startsWith("loader-failure:") && f.title.includes("defect"))).toBe(true)
  })

  const draw = {
    _tag: "RenderPhaseRecorded",
    seq: 0,
    at: 1000,
    phase: "dom-patch",
    label: "weather-city",
    plan: "update",
    screenId: ScreenId.make(2),
    navigation: NavigationId.make(1),
    millis: 12,
    patches: 251,
    mutations: 0,
  } as const

  it("suggests investigating measured updates without promising a saving", () => {
    const findings = analyzeSession([draw, { ...draw, at: 1020 }], null)
    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatchObject({ severity: "suggestion", gain: "24ms measured" })
    expect(findings[0]?.evidence).toContain("502 elements visited")
    expect(findings[0]?.evidence).toContain("0 mutation records")
  })

  it("keeps navigations, screens, routes and real work separate", () => {
    const events: ReadonlyArray<Journal.RouterEvent> = [
      draw,
      { ...draw, navigation: NavigationId.make(2) },
      { ...draw, screenId: ScreenId.make(3) },
      { ...draw, label: "weather-shell" },
      { ...draw, plan: "watch" },
      { ...draw, plan: "keep" },
      { ...draw, plan: "adopt" },
      { ...draw, plan: "mount" },
      { ...draw, mutations: 1 },
      { ...draw, patches: 0 },
      { ...draw, millis: 0 },
      { ...draw, origin: "server" },
    ]
    expect(analyzeSession(events, null)).toEqual([])
  })

  it("makes listener and ref work explicit when no mutation records were observed", () => {
    const findings = analyzeSession(
      [
        { ...draw, listenerChanges: 2, refChanges: 0, cause: "resource" },
        { ...draw, listenerChanges: 1, refChanges: 1, at: 1020, cause: "search" },
      ],
      null,
    )
    expect(findings[0]?.detail).toContain("changed listeners or refs")
    expect(findings[0]?.evidence).toEqual(
      expect.arrayContaining(["3 listener changes", "1 ref change", "0 mutation records", "resource", "search"]),
    )
  })

  it("counts only the two zero-mutation updates when useful resource deliveries alternate with them", () => {
    const findings = analyzeSession(
      [
        { ...draw, at: 980, patches: 374, mutations: 22 },
        draw,
        { ...draw, at: 1020, patches: 291, mutations: 15 },
        { ...draw, at: 1040 },
      ],
      null,
    )
    expect(findings).toHaveLength(1)
    expect(findings[0]?.title).toContain("2 updates")
    expect(findings[0]?.evidence).toContain("502 elements visited")
    expect(findings[0]?.gain).toBe("24ms measured")
  })

  it("returns empty findings when a navigation is clean", () => {
    const events: ReadonlyArray<Journal.RouterEvent> = [
      {
        _tag: "NavigationStarted",
        seq: 1,
        at: 1000,
        navigation: NavigationId.make(1),
        href: "/",
        kind: "push",
        by: "initial",
      },
      { _tag: "CacheHit", seq: 2, at: 1002, route: "home", key: Store.DataKey.make("query:home:{}"), stale: false },
      {
        _tag: "NavigationEnded",
        seq: 3,
        at: 1008,
        navigation: NavigationId.make(1),
        outcome: "committed",
        screen: "Ready",
      },
    ]
    expect(analyzeSession(events, null)).toEqual([])
  })

  it("distinguishes a post-commit refresh from a load that merely finished after commit", () => {
    const commit: Journal.RouterEvent = {
      _tag: "NavigationEnded",
      seq: 2,
      at: 33,
      navigation: NavigationId.make(1),
      outcome: "committed",
    }
    const read = { route: "layout:/", key: Store.DataKey.make("query:Workspace:{}"), operationId: "read" }
    const start: Journal.RouterEvent = { ...read, _tag: "LoaderStarted", seq: 3, at: 34 }
    const end: Journal.RouterEvent = { ...read, _tag: "LoaderEnded", seq: 4, at: 293, millis: 221, outcome: "success" }
    expect(analyzeSession([commit, start, end], null)[0]).toMatchObject({
      severity: "suggestion",
      detail: expect.stringContaining("after commit"),
      targetSeq: 4,
    })
    const next: Journal.RouterEvent = {
      _tag: "NavigationStarted",
      seq: 3,
      at: 34,
      navigation: NavigationId.make(2),
      href: "/next",
      kind: "push",
      by: "user",
    }
    const cases: ReadonlyArray<ReadonlyArray<Journal.RouterEvent>> = [
      [commit, end],
      [{ ...start, seq: 1, at: 10 }, commit, end],
      [{ ...commit, origin: "server" }, start, end],
      [commit, { ...start, operationId: "other" }, end],
      [commit, next, { ...start, seq: 4 }, { ...end, seq: 5 }],
    ]
    for (const events of cases) expect(analyzeSession(events, null)[0]?.severity).toBe("problem")
  })

  it("keeps a layout refresh in the background when a second navigation commits from cache", () => {
    const read = { route: "layout:/", key: Store.DataKey.make("query:Workspace:{}"), operationId: "refresh" }
    const commit: Journal.RouterEvent = {
      _tag: "NavigationEnded",
      seq: 20,
      at: 0,
      navigation: NavigationId.make(1),
      outcome: "committed",
    }
    const start: Journal.RouterEvent = { ...read, _tag: "LoaderStarted", seq: 21, at: 1 }
    const next: Journal.RouterEvent = {
      _tag: "NavigationStarted",
      seq: 22,
      at: 61,
      navigation: NavigationId.make(2),
      operationId: "next",
      href: "/b",
      kind: "push",
      by: "user",
    }
    const hit: Journal.RouterEvent = {
      ...read,
      _tag: "CacheHit",
      seq: 23,
      at: 62,
      operationId: "hit",
      parentIds: ["next"],
      stale: true,
    }
    const done: Journal.RouterEvent = { ...commit, seq: 29, at: 65, navigation: next.navigation, operationId: "next" }
    const joined: Journal.RouterEvent = {
      ...read,
      _tag: "LoadJoined",
      seq: 30,
      at: 66,
      operationId: "join",
      parentIds: ["second-read", "refresh"],
    }
    const end: Journal.RouterEvent = { ...read, _tag: "LoaderEnded", seq: 31, at: 251, millis: 250, outcome: "success" }
    const finding = (...during: Journal.RouterEvent[]) => analyzeSession([commit, start, next, ...during, end], null)[0]
    expect(finding(hit, done, joined)).toMatchObject({
      severity: "suggestion",
      detail: expect.stringContaining("after commit"),
      targetSeq: 31,
    })
    expect(finding(hit)?.severity).toBe("problem")
    expect(finding(hit, { ...joined, seq: 24, at: 63 }, done)?.severity).toBe("problem")
    expect(finding({ ...hit, key: Store.DataKey.make("query:Other:{}") }, done)?.severity).toBe("problem")
    expect(finding({ ...hit, parentIds: ["prefetch"] }, done)?.severity).toBe("problem")
    expect(finding({ ...hit, origin: "server" }, done)?.severity).toBe("problem")
    expect(finding(hit, { ...done, outcome: "cancelled" })?.severity).toBe("problem")
    expect(finding(hit, { ...done, operationId: "other" })?.severity).toBe("problem")
    expect(finding(hit, { ...done, navigation: NavigationId.make(3) })?.severity).toBe("problem")
    expect(analyzeSession([commit, start, hit, done, end], null)[0]?.severity).toBe("problem")
  })

  it("retains the recorded delay after a rule is cleared and never applies new rules retroactively", () => {
    const events: ReadonlyArray<Journal.RouterEvent> = [
      {
        _tag: "LoaderEnded",
        seq: 1,
        at: 1828,
        route: "weather-city",
        key: Store.DataKey.make('query:weather/city:{"slug":"tokyo"}'),
        outcome: "success",
        millis: 828,
        simulatedMillis: 800,
      },
    ]
    const snapshot: Inspector.RouterInspectionSnapshot = {
      href: "/city/tokyo",
      screen: "Ready",
      pending: null,
      origin: null,
      levels: [],
      cache: [],
      rules: [{ id: "profile-network", target: "loader", match: "*", delayMillis: 800, enabled: true }],
      held: [],
      optimistic: [],
    }

    const findings = analyzeSession(events, null)
    expect(findings).toHaveLength(1)
    expect(findings[0]?.severity).toBe("suggestion")
    expect(findings[0]?.detail).toContain("28ms")
    expect(findings[0]?.detail).toContain("+800ms")
    const actual: Journal.RouterEvent = {
      _tag: "LoaderEnded",
      seq: 2,
      at: 2030,
      route: "weather-city",
      key: Store.DataKey.make("city"),
      outcome: "success",
      millis: 260,
    }
    expect(analyzeSession([actual], snapshot)[0]?.severity).toBe("problem")
    expect(analyzeSession([...events, actual], snapshot)[0]?.targetSeq).toBe(2)
  })
})

describe("ReproPack redaction and round-trip (Screen 20)", () => {
  it("redacts sensitive fields and parses back cleanly", () => {
    const events: ReadonlyArray<Journal.RouterEvent> = [
      {
        _tag: "LoaderEnded",
        seq: 1,
        at: 100,
        route: "profile",
        key: Store.DataKey.make("query:user:{}"),
        outcome: "success",
        millis: 12,
        data: { name: "Ada", email: "ada@example.com", nested: { token: "secret-123", password: "pw" } },
      },
    ]
    const pack = buildReproPack({ events, snapshot: null, origin: "http://localhost:5173", redaction: [] })
    const raw = JSON.stringify(pack)
    expect(raw).not.toContain("ada@example.com")
    expect(raw).not.toContain("secret-123")
    expect(raw).toContain("[REDACTED]")
    const parsed = parseReproPack(raw)
    expect(Option.isSome(parsed)).toBe(true)
    expect(Option.getOrThrow(parsed).events).toHaveLength(1)
  })

  it("redacts common secret names however they are written, and sensitive query values", () => {
    const events: ReadonlyArray<Journal.RouterEvent> = [
      {
        _tag: "NavigationStarted",
        seq: 1,
        at: 1,
        navigation: NavigationId.make(1),
        href: "/callback?code=1&access_token=leak-a&state=ok#top",
        kind: "push",
        by: "user",
      },
      {
        _tag: "LoaderEnded",
        seq: 2,
        at: 2,
        route: "account",
        key: Store.DataKey.make("query:account:{}"),
        outcome: "success",
        millis: 3,
        data: {
          accessToken: "leak-b",
          refresh_token: "leak-c",
          "x-api-key": "leak-d",
          session: "leak-e",
          sessionId: "leak-f",
          Authorization: "Bearer leak-g",
          profile: { privateKey: "leak-h" },
          keyboard: "visible",
        },
      },
    ]
    const raw = JSON.stringify(
      buildReproPack({ events, snapshot: null, origin: "http://localhost:5173", redaction: [] }),
    )
    expect(raw).not.toMatch(/leak-/)
    // What replay needs stays: the cache key, other fields, and the rest of the address.
    expect(raw).toContain("query:account:{}")
    expect(raw).toContain(`"keyboard":"visible"`)
    expect(raw).toContain("/callback?code=1&access_token=%5BREDACTED%5D&state=ok#top")
  })

  it("withholds the names an app adds, also in a pop-out that received them", () => {
    const events: ReadonlyArray<Journal.RouterEvent> = [
      {
        _tag: "NavigationStarted",
        seq: 1,
        at: 1,
        navigation: NavigationId.make(1),
        href: "/patients?ssn=leak-a&page=2",
        kind: "push",
        by: "user",
      },
      {
        _tag: "LoaderEnded",
        seq: 2,
        at: 2,
        route: "patient",
        key: Store.DataKey.make("query:patient:{}"),
        outcome: "success",
        millis: 3,
        data: { ssn: "leak-b", diagnosis: { code: "leak-c" }, ward: "east" },
      },
    ]
    const redaction = [/^ssn$/i, /^diagnosis$/g]
    const own = JSON.stringify(buildReproPack({ events, snapshot: null, origin: "http://localhost:5173", redaction }))
    expect(own).not.toMatch(/leak-/)
    expect(own).toContain(`"ward":"east"`)
    expect(own).toContain("page=2")
    // A pop-out learns the patterns from the tab's summary; one it cannot compile is dropped.
    const summary = decodeSummary({
      ...summaryOf(toRules(redaction)),
      redact: [...toRules(redaction), { source: "(", flags: "" }],
    })
    const received = fromRules(summary.redact ?? [])
    expect(received).toHaveLength(2)
    const relayed = buildReproPack({ events, snapshot: null, origin: "http://localhost:5173", redaction: received })
    expect(JSON.stringify(relayed.events)).toBe(JSON.stringify(JSON.parse(own).events))
  })
})

it.effect("rejects invalid recordings before replacing the current timeline", () =>
  Effect.gen(function* () {
    const empty = buildReproPack({ events: [], snapshot: null, origin: "https://app.test", redaction: [] })
    for (const raw of [
      "{",
      '{"version":1,"events":[null]}',
      ...[
        { events: [null] },
        { events: [{ _tag: "NavigationStarted" }] },
        { rules: [{}] },
        { version: 2 },
        { cacheCount: -1 },
      ].map((fields) => JSON.stringify({ ...empty, ...fields })),
    ]) {
      expect(Option.isNone(parseReproPack(raw))).toBe(true)
      expect(yield* Effect.flip(decodeReproPack(raw))).toBeInstanceOf(InvalidReproPack)
    }
  }),
)
