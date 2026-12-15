import type { Journal } from "@adeptus/core"
import { Array as Arr, Boolean as Bool, Match, Number as Num, Option } from "effect"
import { constUndefined, constVoid } from "effect/Function"
import type { TimelineEntry } from "./Timeline"

type Sample = typeof Journal.TransportRecorded.Type
type Identity = Pick<Sample, "origin" | "route" | "scopeId" | "channelId" | "transport">

export interface TransportRecord extends Sample {
  readonly entry: TimelineEntry
  readonly key: string
  readonly index: number
}

export type ConnectionState = Exclude<Sample["phase"], "gap" | "activity"> | "unknown"

interface Counts {
  readonly records: ReadonlyArray<TransportRecord>
  readonly windows: ReadonlyArray<TransportRecord>
  readonly messages: number | undefined
  readonly replayed: number | undefined
  readonly missing: number | undefined
  readonly state: ConnectionState
  readonly partial: boolean
}

export interface Attempt extends Counts {
  readonly key: string
  readonly attempt: number
  readonly startAt: number | undefined
  readonly openAt: number | undefined
  readonly closeAt: number | undefined
  readonly timeToOpenMs: number | undefined
  readonly openMs: number | undefined
  readonly retryMs: number | undefined
}

export interface Connection extends Identity, Counts {
  readonly key: string
  readonly mountKey: string
  readonly attempts: ReadonlyArray<Attempt>
  readonly reconnects: number | undefined
}

export interface Commit {
  readonly key: string
  readonly navigation: number
  readonly href: string | undefined
  readonly at: number
  readonly durationMs: number | undefined
  readonly screen: string | undefined
  readonly entry: TimelineEntry
  readonly index: number
  readonly origin: Sample["origin"]
}

export interface ConnectionModel {
  readonly channels: ReadonlyArray<Connection>
  readonly commits: ReadonlyArray<Commit>
  readonly startAt: number
  readonly endAt: number
  readonly records: ReadonlyArray<TransportRecord>
  readonly partial: boolean
}

export const connectionKey = ({ origin = "client", transport, scopeId, channelId, route }: Identity) =>
  `${origin}:live:${transport}:${scopeId}:${channelId}:${route}`

export const attemptKey = (record: Sample) => `${connectionKey(record)}:attempt:${record.attempt}`

// No windows, or a window without a counter, cannot establish a total of zero.
const measured = (records: ReadonlyArray<TransportRecord>, field: "messages" | "replayed" | "missing") =>
  Arr.match(records, {
    onEmpty: constUndefined,
    onNonEmpty: (rows) =>
      Option.getOrUndefined(Option.map(Option.all(rows.map((row) => Option.fromUndefinedOr(row[field]))), Num.sumAll)),
  })

export const connectionCounts = (records: ReadonlyArray<TransportRecord>) => {
  const windows = records.filter((r) => r.phase === "activity")
  return {
    records,
    windows,
    messages: measured(windows, "messages"),
    replayed: measured(windows, "replayed"),
    missing: measured(
      records.filter((r) => r.phase === "gap"),
      "missing",
    ),
  }
}

const elapsed = (start: number | undefined, end: number | undefined) =>
  Option.getOrUndefined(
    Option.filter(
      Option.zipWith(Option.fromUndefinedOr(start), Option.fromUndefinedOr(end), (from, to) => to - from),
      (ms) => ms >= 0,
    ),
  )

const lifecycle = (record: TransportRecord) => record.phase !== "activity" && record.phase !== "gap"
const observedState = (records: ReadonlyArray<TransportRecord>, last: TransportRecord): ConnectionState => {
  const state = records.findLast((r) => r.index <= last.index && r.attempt === last.attempt && lifecycle(r))
  return Match.value(state?.phase).pipe(
    Match.whenOr(undefined, "gap", "activity", () => "unknown" as const),
    Match.orElse((phase) => phase),
  )
}

const attemptOf = (records: Arr.NonEmptyReadonlyArray<TransportRecord>, previous: Attempt | undefined): Attempt => {
  const first = records[0]
  const { attempt } = first
  const start = Option.liftPredicate(first, (r) => r.phase === "connecting" || r.phase === "reconnecting")
  const startAt = Option.getOrUndefined(Option.map(start, (r) => r.at))
  const open = records.find((r) => r.phase === "open")
  const close = records.find((r) => r.phase === "closed")
  const retryMs = Bool.match(first.phase === "reconnecting" && previous?.attempt === attempt - 1, {
    onTrue: () => elapsed(previous?.closeAt, startAt),
    onFalse: constUndefined,
  })
  return {
    ...connectionCounts(records),
    key: attemptKey(first),
    attempt,
    startAt,
    openAt: open?.at,
    closeAt: close?.at,
    timeToOpenMs: open?.elapsedMs,
    retryMs,
    // A failed attempt can close before it ever opens. Its elapsed time is
    // connection setup, not time spent open.
    openMs: Bool.match(open !== undefined, { onTrue: () => close?.elapsedMs, onFalse: constUndefined }),
    state: observedState(records, Arr.lastNonEmpty(records)),
    partial: Option.isNone(start) || (open === undefined && records.some((r) => !lifecycle(r))),
  }
}

const channelOf = (records: Arr.NonEmptyReadonlyArray<TransportRecord>): Connection => {
  const { origin = "client", scopeId, channelId, route, transport } = records[0]
  const attempts: Array<Attempt> = []
  for (const rows of Object.values(Arr.groupBy(records, (r) => `attempt:${r.attempt}`))) {
    attempts.push(attemptOf(rows, attempts.at(-1)))
  }
  // Every attempt but the last one closed before the next began.
  const partial =
    attempts.some((a, i) => a.partial || a.attempt !== i + 1) ||
    attempts.slice(0, -1).some((a) => a.closeAt === undefined)
  return {
    ...connectionCounts(records),
    key: connectionKey(records[0]),
    mountKey: `${origin}:mount:${scopeId}:${route}`,
    origin,
    scopeId,
    channelId,
    route,
    transport,
    attempts,
    partial,
    state: attempts.at(-1)?.state ?? "unknown",
    reconnects: Bool.match(partial, { onTrue: constUndefined, onFalse: () => attempts.length - 1 }),
  }
}

// The recorder assigns seq 0 to every sample. A commit and a close can also
// share a timestamp, so compare their capture positions on the same writer.
export const stateAtCommit = (channel: Connection, commit: Commit): ConnectionState | "not-started" => {
  const latest = channel.records.findLast((r) => r.index < commit.index)
  const notStarted = Option.exists(
    Arr.head(channel.records),
    (first) => first.attempt === 1 && first.phase === "connecting",
  )
  return Match.value(latest).pipe(
    Match.when(
      () => channel.origin !== commit.origin,
      () => "unknown" as const,
    ),
    Match.when(undefined, () =>
      Bool.match(notStarted, {
        onTrue: () => "not-started" as const,
        onFalse: () => "unknown" as const,
      }),
    ),
    Match.orElse((r) => observedState(channel.records, r)),
  )
}

/** A snapshot is an inclusive prefix. Filtering the resulting records for
 * display must never change the observed channel totals or commit times. */
export const buildConnections = (entries: ReadonlyArray<TimelineEntry>, through?: TimelineEntry): ConnectionModel => {
  const snapshot = Option.match(Option.fromUndefinedOr(through), {
    onNone: () => entries,
    onSome: (entry) => entries.slice(0, entries.indexOf(entry) + 1),
  })
  const records: Array<TransportRecord> = []
  const commits: Array<Commit> = []
  const starts = new Map<string, typeof Journal.NavigationStarted.Type>()
  const navKey = ({ origin = "client", navigation }: { origin?: Sample["origin"]; navigation: number }) =>
    `${origin}:nav:${navigation}`
  snapshot.forEach((entry, index) => {
    Match.value(entry.raw).pipe(
      Match.when({ _tag: "TransportRecorded" }, (raw) => {
        const key = `${connectionKey(raw)}:record:${entry.captureId ?? index}`
        records.push({ ...raw, entry, index, key })
      }),
      Match.when({ _tag: "NavigationStarted" }, (raw) => {
        starts.set(navKey(raw), raw)
      }),
      Match.when({ _tag: "NavigationEnded", outcome: "committed" }, (raw) => {
        const key = navKey(raw)
        const start = starts.get(key)
        commits.push({
          key,
          index,
          entry,
          at: raw.at,
          navigation: raw.navigation,
          screen: raw.screen,
          origin: raw.origin ?? "client",
          href: start?.href,
          durationMs: elapsed(start?.at, raw.at),
        })
        starts.delete(key)
      }),
      Match.orElse(constVoid),
    )
  })
  const channels = Object.values(Arr.groupBy(records, connectionKey)).map(channelOf)
  return {
    records,
    channels,
    commits,
    startAt: snapshot[0]?.at ?? 0,
    endAt: snapshot.at(-1)?.at ?? 0,
    partial: channels.some((channel) => channel.partial),
  }
}
