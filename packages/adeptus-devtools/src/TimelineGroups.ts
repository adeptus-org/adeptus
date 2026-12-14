import { Match, Option } from "effect"
import type { Journal } from "@adeptus/core"
import type * as Rows from "./Rows"
import type { TimelineEntry } from "./Timeline"
import { matchesEntry } from "./Measurements"
import { connectionKey } from "./Connections"
import { transportName } from "./TraceDetails"

interface NavGroup {
  readonly id: string
  readonly independent: boolean
  readonly verb: string
  readonly href: string
  readonly by?: string | undefined
  readonly startAt: number
  endAt: number
  outcome: Exclude<Rows.Tone, "neutral">
  outcomeLabel: string
  readonly items: Array<TimelineEntry>
}

export const journalEvents = (items: ReadonlyArray<TimelineEntry>) =>
  items.map(({ raw }) => raw).filter((raw) => "_tag" in raw)

const navigationOutcome = Match.type<Journal.NavigationOutcome>().pipe(
  Match.withReturnType<NavGroup["outcome"]>(),
  Match.when("committed", () => "good"),
  Match.when("failed", () => "bad"),
  Match.orElse(() => "muted"),
)

type Result = Pick<NavGroup, "outcome" | "outcomeLabel">

const actionOutcome: Record<Journal.RunStatus, Result | undefined> = {
  pending: undefined,
  done: { outcome: "good", outcomeLabel: "committed" },
  error: { outcome: "bad", outcomeLabel: "error" },
  forgotten: { outcome: "muted", outcomeLabel: "forgotten" },
}

const connectionOutcome = Match.type<typeof Journal.TransportRecorded.Type.phase>().pipe(
  Match.withReturnType<Result | undefined>(),
  Match.when("open", () => ({ outcome: "good", outcomeLabel: "open" })),
  Match.whenOr("activity", "gap", () => undefined),
  Match.orElse((phase) => ({ outcome: "muted", outcomeLabel: phase })),
)

interface Address {
  readonly independent?: TimelineEntry["groupHeader"]
  readonly origin: string
  readonly key: string
  readonly result?: Result | undefined
}

const address: (raw: TimelineEntry["raw"]) => Address = Match.type<TimelineEntry["raw"]>().pipe(
  // Manual HTTP probes belong to their own series. They can run long after
  // the navigation committed or concurrently with the next one.
  Match.when({ _tag: "HttpReadRecorded" }, ({ origin = "client", cacheLayer, route }) => {
    const key = `${origin}:http:${cacheLayer}:${route}`
    return { origin: key, key, independent: { verb: "HTTP", href: `${route} · ${cacheLayer}` } }
  }),
  // A connection can outlive several navigations. Partition both the owner
  // and the fallback lane so an unrelated draw still goes to its navigation.
  Match.when({ _tag: "TransportRecorded" }, (event) => {
    const { scopeId, route, phase } = event
    const key = connectionKey(event)
    return {
      origin: key, key, independent: { verb: transportName(event), href: `${route} · scope #${scopeId}` },
      result: connectionOutcome(phase),
    }
  }),
  Match.when({ _tag: "NavigationEnded" }, ({ origin = "client", navigation, outcome }) => ({
    origin, key: `${origin}:nav:${navigation}`,
    result: { outcome: navigationOutcome(outcome), outcomeLabel: outcome },
  })),
  Match.when({ _tag: "ActionRun" }, ({ origin = "client", run, status }) => ({
    origin, key: `${origin}:run:${run}`, result: actionOutcome[status],
  })),
  Match.when({ navigation: Match.number }, ({ origin = "client", navigation }) => ({ origin, key: `${origin}:nav:${navigation}` })),
  Match.when({ run: Match.number }, ({ origin = "client", run }) => ({ origin, key: `${origin}:run:${run}` })),
  Match.when({ origin: "server" }, () => ({ origin: "server", key: "server" })),
  Match.orElse(() => ({ origin: "client", key: "client" })),
)

/** A late commit, draw or action result can arrive after another header. Keep
 * explicit owners, including server and client ids that both start at one. */
export const buildGroups = (entries: ReadonlyArray<TimelineEntry>) => {
  const groups: Array<NavGroup> = []
  const owners = new Map<string, NavGroup>()
  const latest = new Map<string, NavGroup>()

  const open = (entry: TimelineEntry, { origin, key, independent }: Address) => {
    const header = entry.groupHeader ?? independent
    // A client's preparation samples can precede INITIAL. Carry those samples
    // into the navigation without consuming any preceding server trace.
    const previous = Option.filter(Option.fromUndefinedOr(latest.get(origin)), (group) =>
      header?.verb === "INITIAL" && group.verb === "SESSION")
    const initial = Option.getOrUndefined(previous)
    const group: NavGroup = {
      id: `grp-${key}-${entry.seq}-${entry.at}`,
      independent: independent !== undefined,
      verb: header?.verb ?? "SESSION",
      href: header?.href ?? "/",
      by: header?.by,
      startAt: initial?.startAt ?? entry.at,
      endAt: initial?.endAt ?? entry.at,
      items: initial?.items ?? [],
      ...Option.match(Option.fromUndefinedOr(entry.groupHeader), {
        onSome: (): Result => ({ outcome: "muted", outcomeLabel: "in flight" }),
        onNone: (): Result => ({ outcome: "good", outcomeLabel: "ready" }),
      }),
    }
    Option.match(previous, {
      onSome: (session) => { groups[groups.indexOf(session)] = group },
      onNone: () => { groups.push(group) },
    })
    latest.set(origin, group)
    return group
  }

  for (const entry of entries) {
    const target = address(entry.raw)
    const owner = owners.get(target.key)
    const group = Option.match(Option.fromUndefinedOr(entry.groupHeader), {
      onSome: () => {
        const next = open(entry, target)
        owners.set(target.key, next)
        return next
      },
      onNone: () => owner ?? latest.get(target.origin) ?? open(entry, target),
    })
    group.items.push(entry)
    group.endAt = Math.max(group.endAt, entry.at)
    // An orphan result can be shown in a session but must not close it.
    const result = (owner ?? target.independent) && target.result
    group.outcome = result?.outcome ?? group.outcome
    group.outcomeLabel = result?.outcomeLabel ?? group.outcomeLabel
  }
  return groups
}

/** Navigation links remain local to the selected recording. A commit can
 * survive its start in the retention window, so keep it addressable too. */
export const navigationGroups = (groups: ReturnType<typeof buildGroups>, focus: TimelineEntry | undefined) => {
  const navigations = groups.flatMap(group => {
    const start = group.items.find(e => e.groupHeader?.navId !== undefined)
    const end = group.items.find(e => "_tag" in e.raw && e.raw._tag === "NavigationEnded")
    const id = start?.groupHeader?.navId ?? Option.getOrUndefined(Option.map(
      Option.filter(Option.fromUndefinedOr(end?.raw), e => "_tag" in e && e._tag === "NavigationEnded"),
      event => event.navigation,
    ))
    return Option.toArray(Option.map(Option.fromUndefinedOr(id), navId => ({ group, navId, start, end })))
  })
  const current = navigations.find(n => focus && n.group.items.includes(focus)) ?? navigations.at(-1)
  const commit = Option.getOrUndefined(Option.filter(Option.fromUndefinedOr(current?.end),
    ({ raw }) => "_tag" in raw && raw._tag === "NavigationEnded" && raw.outcome === "committed"))
  return { navigations, current, commit }
}

/** Filters can hide the row that opened a group, never its time origin, outcome
 * or identity. Collapse start/end pairs before deciding which spans to show. */
export const visibleGroups = (groups: ReadonlyArray<NavGroup>, kinds: ReadonlySet<Rows.Kind>, search: string, show: (entry: TimelineEntry) => boolean = () => true) => {
  const q = search.trim().toLowerCase()
  return groups.map((group) => {
    const showGroup = !q || group.href.toLowerCase().includes(q)
    const visible = group.items.filter((entry) => show(entry) && kinds.has(entry.row.kind) && (showGroup || matchesEntry(entry, q)))
    return { ...group, visible }
  }).filter(({ visible }) => visible.length > 0)
}
