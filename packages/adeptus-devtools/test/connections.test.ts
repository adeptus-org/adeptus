import { NavigationId, type Journal } from "@adeptus/core"
import { describe, expect, it } from "vitest"
import { attemptKey, buildConnections, connectionCounts, stateAtCommit } from "../src/Connections"
import { rowOf } from "../src/Rows"
import type { TimelineEntry } from "../src/Timeline"

type Sample = typeof Journal.TransportRecorded.Type

const entry = (raw: Journal.RouterEvent, captureId: number): TimelineEntry => ({
  raw,
  captureId,
  at: raw.at,
  seq: String(raw.seq),
  boundary: raw._tag === "NavigationStarted",
  row: rowOf(raw, { navigation: () => undefined }),
})

const sample = (at: number, phase: Sample["phase"], fields: Partial<Sample> = {}): Sample => ({
  _tag: "TransportRecorded",
  seq: 0,
  route: "orbit-shell",
  scopeId: 1,
  channelId: 1,
  transport: "sse",
  attempt: 1,
  phase,
  at,
  ...fields,
})
const socket = (at: number, phase: Sample["phase"], fields: Partial<Sample> = {}) =>
  sample(at, phase, { transport: "websocket", channelId: 2, ...fields })
const start = (id: number, at: number, href: string): typeof Journal.NavigationStarted.Type => ({
  _tag: "NavigationStarted",
  at,
  seq: id * 2 - 1,
  navigation: NavigationId.make(id),
  href,
  by: "user",
  kind: "push",
})
const commit = (id: number, at: number): typeof Journal.NavigationEnded.Type => ({
  _tag: "NavigationEnded",
  at,
  seq: id * 2,
  navigation: NavigationId.make(id),
  outcome: "committed",
  screen: "Ready",
})

// Órbita recording with wall times relative to the first navigation.
const orbit = [
  start(1, 0, "/?sat=terra"),
  commit(1, 18),
  sample(51, "connecting"),
  socket(52, "connecting"),
  sample(68, "open", { elapsedMs: 17.8 }),
  socket(79, "open", { elapsedMs: 27 }),
  start(2, 152, "/streaming?mode=fault"),
  commit(2, 177),
  sample(1070, "activity", {
    elapsedMs: 1000.8,
    messages: 2,
    replayed: 0,
    firstSequence: 1797171883,
    lastSequence: 1797171884,
  }),
  socket(1081, "activity", { elapsedMs: 1000.2, messages: 1 }),
  start(3, 2062, "/streaming?mode=reverse"),
  commit(3, 2071),
  sample(3077, "activity", {
    elapsedMs: 1001.2,
    messages: 2,
    replayed: 0,
    firstSequence: 1797171885,
    lastSequence: 1797171886,
  }),
  start(4, 3798, "/operaciones"),
  commit(4, 3807),
  sample(4078, "activity", {
    elapsedMs: 7.6,
    messages: 1,
    replayed: 0,
    firstSequence: 1797171887,
    lastSequence: 1797171887,
  }),
  sample(4078, "closed", { elapsedMs: 4010.1 }),
  socket(4142, "closed", { elapsedMs: 4063 }),
  socket(5659, "reconnecting", { attempt: 2 }),
  socket(5662, "open", { attempt: 2, elapsedMs: 3.7 }),
  socket(6665, "activity", { attempt: 2, elapsedMs: 1002, messages: 1 }),
  sample(18157, "reconnecting", { attempt: 2 }),
  sample(18167, "open", { attempt: 2, elapsedMs: 10.3 }),
  sample(18167, "gap", { attempt: 2, missing: 2, firstSequence: 1797171888, lastSequence: 1797171889 }),
  sample(18210, "activity", {
    attempt: 2,
    messages: 12,
    replayed: 12,
    elapsedMs: 42.5,
    firstSequence: 1797171890,
    lastSequence: 1797171901,
  }),
  sample(18210, "closed", { attempt: 2, elapsedMs: 42.9 }),
  socket(18277, "closed", { attempt: 2, elapsedMs: 12615 }),
].map(entry)

describe("Connections", () => {
  it("keeps received, replayed and missing counts separate across attempts", () => {
    const model = buildConnections(orbit)
    const [sse, ws] = model.channels
    expect(model).toMatchObject({ startAt: 0, endAt: 18277, partial: false })
    expect(model.records).toHaveLength(19)
    expect(model.records.filter((row) => row.attempt === 2)).toHaveLength(9)
    const filtered = sse.records.filter((row) => attemptKey(row) === sse.attempts[1].key)
    expect(connectionCounts(filtered)).toMatchObject({ messages: 12, replayed: 12 })
    expect(sse).toMatchObject({ state: "closed", messages: 17, replayed: 12, missing: 2, reconnects: 1 })
    expect(sse.windows).toHaveLength(4)
    expect(sse.attempts[0]).toMatchObject({ messages: 5, replayed: 0, timeToOpenMs: 17.8, openMs: 4010.1 })
    expect(sse.attempts[1]).toMatchObject({
      messages: 12,
      replayed: 12,
      missing: 2,
      timeToOpenMs: 10.3,
      openMs: 42.9,
      retryMs: 14079,
      windows: [{ firstSequence: 1797171890, lastSequence: 1797171901, elapsedMs: 42.5 }],
    })
    expect(ws).toMatchObject({ state: "closed", reconnects: 1, messages: 2, replayed: undefined, missing: undefined })
    expect(ws.windows).toHaveLength(2)
    expect(ws.attempts[1]).toMatchObject({ retryMs: 1517, openMs: 12615, timeToOpenMs: 3.7, messages: 1 })
  })

  it("reports only information available at commit, without extending navigation time", () => {
    const { commits, channels } = buildConnections(orbit)
    expect(commits.map((c) => c.durationMs)).toEqual([18, 25, 9, 9])
    for (const channel of channels) {
      expect(commits.map((c) => stateAtCommit(channel, c))).toEqual(["not-started", "open", "open", "open"])
    }
    const snapshot = buildConnections(orbit, commits[3].entry)
    expect(snapshot.endAt).toBe(3807)
    expect(snapshot.records).toHaveLength(7)
    expect(snapshot.channels).toMatchObject([
      { state: "open", messages: 4, replayed: 0, missing: undefined, reconnects: 0 },
      { state: "open", messages: 1, replayed: undefined, missing: undefined, reconnects: 0 },
    ])
  })

  it("uses capture order at equal timestamps, even for identical seq-zero events", () => {
    const records = [
      sample(0, "connecting"),
      commit(1, 0),
      sample(0, "open", { elapsedMs: 0 }),
      commit(2, 0),
      sample(0, "activity", { messages: 1 }),
      sample(0, "activity", { messages: 1 }),
      sample(0, "closed", { elapsedMs: 0 }),
      commit(3, 0),
    ].map(entry)
    const {
      commits,
      channels: [channel],
    } = buildConnections(records)
    expect(commits.map((c) => stateAtCommit(channel, c))).toEqual(["connecting", "open", "closed"])
    expect(channel.attempts[0]).toMatchObject({ timeToOpenMs: 0, openMs: 0 })
    expect(new Set(channel.records.map((row) => row.key)).size).toBe(5)
    expect(buildConnections(records.slice(5)).records[0].key).toBe(channel.windows[1].key)
    expect(buildConnections(records, commits[1].entry).channels[0].messages).toBeUndefined()
  })

  it("shows retained totals and one complete retry without inventing the missing history", () => {
    const model = buildConnections(orbit.slice(-6))
    const [sse, ws] = model.channels
    expect(model.partial).toBe(true)
    expect(sse).toMatchObject({ partial: true, messages: 12, replayed: 12, missing: 2, reconnects: undefined })
    expect(sse.attempts[0]).toMatchObject({ partial: false, attempt: 2, retryMs: undefined })
    expect(ws).toMatchObject({ partial: true, state: "closed", messages: undefined, reconnects: undefined })
    expect(ws.attempts[0].openMs).toBeUndefined()
  })

  it("distinguishes simultaneous channels, remounts and server records with reused identifiers", () => {
    const model = buildConnections(
      (
        [
          sample(0, "connecting"),
          sample(0, "connecting", { channelId: 2 }),
          sample(1, "open"),
          sample(2, "connecting", { origin: "server" }),
          sample(3, "connecting", { scopeId: 2 }),
          sample(3, "connecting", { route: "other" }),
          { ...start(1, 5, "/ssr"), origin: "server" },
          start(1, 10, "/client"),
          { ...commit(1, 15), origin: "server" },
          commit(1, 17),
          { ...commit(2, 18), outcome: "failed" },
        ] satisfies Journal.RouterEvent[]
      ).map(entry),
    )
    expect(new Set(model.channels.map((c) => c.key)).size).toBe(5)
    expect(new Set(model.channels.map((c) => c.mountKey)).size).toBe(4)
    expect(model.commits.map((c) => [c.href, c.durationMs])).toEqual([
      ["/ssr", 10],
      ["/client", 7],
    ])
    expect(model.commits.map((c) => stateAtCommit(model.channels[0], c))).toEqual(["unknown", "open"])
  })

  it("does not infer loss, time open or a prior state from an unobserved period", () => {
    const model = buildConnections(
      [
        commit(1, 1),
        sample(2, "activity", { messages: 1 }),
        commit(2, 3),
        sample(50000, "closed", { elapsedMs: 501 }),
        sample(60000, "reconnecting", { attempt: 3 }),
        sample(61000, "closed", { attempt: 3, elapsedMs: 1000 }),
      ].map(entry),
    )
    const [channel] = model.channels
    expect(model.commits.map((c) => stateAtCommit(channel, c))).toEqual(["unknown", "unknown"])
    expect(model.commits[0]).toMatchObject({ durationMs: undefined, href: undefined })
    expect(channel.missing).toBeUndefined()
    expect(channel.attempts[1]).toMatchObject({ retryMs: undefined, openMs: undefined })
  })
})
