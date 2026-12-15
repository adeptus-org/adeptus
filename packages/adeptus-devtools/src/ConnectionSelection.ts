import { Array as Arr, Boolean as Bool, Effect, Match, Option, SubscriptionRef } from "effect"
import {
  attemptKey,
  buildConnections,
  connectionCounts,
  connectionKey,
  type Connection,
  type TransportRecord,
} from "./Connections"
import { matchesEntry } from "./Measurements"
import type { DevtoolsStoreShape } from "./Store"
import type { TimelineEntry, TimelineShape } from "./Timeline"

/** What the connections tab shows. A patch clears a choice by setting it to `undefined`. */
export interface ConnectionSelection {
  readonly query: string
  readonly channel?: string | undefined
  readonly status: string
  readonly selected?: string | undefined
  readonly record?: TimelineEntry | undefined
  readonly commit?: TimelineEntry | undefined
  readonly collapsed: ReadonlySet<string>
  readonly expanded: ReadonlySet<string>
  readonly expandMatches: boolean
}

export const initialConnections: ConnectionSelection = {
  query: "",
  status: "all",
  collapsed: new Set(),
  expanded: new Set(),
  expandMatches: false,
}

export const atCommit = (store: DevtoolsStoreShape, commit: TimelineEntry) =>
  Effect.andThen(
    SubscriptionRef.set(store.connections, { ...initialConnections, commit }),
    Effect.sync(() => store.mainTabs.instance.api.setValue("connections")),
  )

export const openNavigation = (store: DevtoolsStoreShape, timeline: TimelineShape, entry: TimelineEntry) =>
  Effect.gen(function* () {
    yield* SubscriptionRef.set(timeline.navigationEntry, entry)
    yield* SubscriptionRef.set(timeline.selectedEntry, entry)
    store.inspectorTabs.instance.api.setValue("event")
    store.mainTabs.instance.api.setValue("navigation")
  })

export const selectRecord = (record: TimelineEntry): Partial<ConnectionSelection> =>
  Match.value(record.raw).pipe(
    Match.when({ _tag: "TransportRecorded" }, (raw) => {
      const selected = connectionKey(raw)
      return { selected, record, expanded: new Set([selected, attemptKey(raw)]) }
    }),
    Match.orElse(() => ({})),
  )

export const inspectTransport = (store: DevtoolsStoreShape, entry: TimelineEntry) =>
  Effect.andThen(
    SubscriptionRef.set(store.connections, { ...initialConnections, ...selectRecord(entry) }),
    Effect.sync(() => store.mainTabs.instance.api.setValue("connections")),
  )

// Field tokens are exact. A search for attempt=2 must not include attempt=20.
const matches = (record: TransportRecord, term: string) => {
  const fields = {
    transport: record.transport,
    phase: record.phase,
    route: record.route,
    attempt: record.attempt,
    scope: record.scopeId,
    scopeid: record.scopeId,
    channel: record.channelId,
    channelid: record.channelId,
    messages: record.messages,
    replayed: record.replayed,
    missing: record.missing,
    firstsequence: record.firstSequence,
    lastsequence: record.lastSequence,
  }
  return Bool.match(term.includes("="), {
    onTrue: () =>
      Object.entries(fields).some(([key, value]) => value !== undefined && `${key}=${value}`.toLowerCase() === term),
    onFalse: () => matchesEntry(record.entry, term),
  })
}

export const channelVisible = (channel: Connection, status: string) =>
  status === "all" || status === channel.state || (status === "gaps" && channel.records.some((r) => r.phase === "gap"))

/** Filter only after counting retained activity. A field search may reveal a
 * gap without its neighboring window, but that window still belongs to the attempt. */
export const connectionView = (entries: ReadonlyArray<TimelineEntry>, selection: ConnectionSelection) => {
  const model = buildConnections(entries, selection.commit)
  const selectedCommit = model.commits.find((c) => c.entry === selection.commit)
  const terms = selection.query.toLowerCase().split(/\s+/).filter(Boolean)
  const firstMount = new Map<string, string>()
  const laterMounts = new Set<string>()
  for (const c of model.channels) {
    const route = `${c.origin}:${c.route}`
    const first = firstMount.get(route) ?? c.mountKey
    firstMount.set(route, first)
    if (first !== c.mountKey) laterMounts.add(c.mountKey)
  }
  const visible = model.channels
    .filter((c) => channelVisible(c, selection.status) && (!selection.channel || c.key === selection.channel))
    .flatMap((channel) => {
      const attempts = channel.attempts.flatMap((attempt) => {
        const records = attempt.records.filter((r) => terms.every((t) => matches(r, t)))
        return Arr.fromOption(Option.liftPredicate({ attempt, records }, (slice) => slice.records.length > 0))
      })
      const records = attempts.flatMap((a) => a.records)
      return Arr.fromOption(
        Option.liftPredicate({ channel, attempts, ...connectionCounts(records) }, (slice) => slice.records.length > 0),
      )
    })
  const mounts = Object.values(Arr.groupBy(visible, (v) => v.channel.mountKey))
  const selected = visible.find((s) => s.channel.key === selection.selected) ?? visible[0]
  const record = selected?.records.find((r) => r.entry === selection.record)
  const expanded = (key: string) =>
    !selection.collapsed.has(key) && (selection.expandMatches || selection.expanded.has(key))
  const mountOpen = (key: string) => !selection.collapsed.has(key)
  return { model, mounts, visible, selected, record, selectedCommit, expanded, mountOpen, laterMounts }
}

export type ConnectionView = ReturnType<typeof connectionView>
export type ChannelSlice = ConnectionView["visible"][number]
