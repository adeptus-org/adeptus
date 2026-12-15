import { Array as Arr, Match, Option } from "effect"
import { BoundedLog } from "./BoundedLog"
import type { Journal } from "@adeptus/core"
import * as Rows from "./Rows"
import type { TimelineEntry } from "./Timeline"
import { matchesEntry } from "./Measurements"
import { connectionKey } from "./Connections"
import { transportName } from "./TraceDetails"

/** One operation of the recording and its rows, as it stood when it was read. */
export interface NavGroup {
  readonly id: string
  readonly independent: boolean
  readonly verb: string
  readonly href: string
  readonly by?: string | undefined
  readonly startAt: number
  readonly endAt: number
  readonly outcome: Exclude<Rows.Tone, "neutral">
  readonly outcomeLabel: string
  readonly items: ReadonlyArray<TimelineEntry>
}

export const journalEvents = (items: Iterable<TimelineEntry>): Array<Journal.RouterEvent> => {
  const events: Array<Journal.RouterEvent> = []
  for (const { raw } of items) if ("_tag" in raw) events.push(raw)
  return events
}

/** Whether the filters show every row: then each group with rows shows some. */
export const showsEveryRow = (
  kinds: ReadonlySet<Rows.Kind>,
  search: string,
  policy: {
    readonly hidden: ReadonlyArray<unknown>
    readonly only?: unknown
    readonly chain?: unknown
  },
) =>
  kinds.size === Rows.Kind.literals.length &&
  search.trim() === "" &&
  policy.hidden.length === 0 &&
  policy.only === undefined &&
  policy.chain === undefined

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
      origin: key,
      key,
      independent: { verb: transportName(event), href: `${route} · scope #${scopeId}` },
      result: connectionOutcome(phase),
    }
  }),
  Match.when({ _tag: "NavigationEnded" }, ({ origin = "client", navigation, outcome }) => ({
    origin,
    key: `${origin}:nav:${navigation}`,
    result: { outcome: navigationOutcome(outcome), outcomeLabel: outcome },
  })),
  Match.when({ _tag: "ActionRun" }, ({ origin = "client", run, status }) => ({
    origin,
    key: `${origin}:run:${run}`,
    result: actionOutcome[status],
  })),
  Match.when({ navigation: Match.number }, ({ origin = "client", navigation }) => ({
    origin,
    key: `${origin}:nav:${navigation}`,
  })),
  Match.when({ run: Match.number }, ({ origin = "client", run }) => ({ origin, key: `${origin}:run:${run}` })),
  Match.when({ origin: "server" }, () => ({ origin: "server", key: "server" })),
  Match.orElse(() => ({ origin: "client", key: "client" })),
)

/** A group as the grouping keeps it: it changes as rows join and leave it. */
interface Cell {
  id: string
  independent: boolean
  verb: string
  href: string
  by: string | undefined
  startAt: number
  endAt: number
  outcome: NavGroup["outcome"]
  outcomeLabel: string
  rows: BoundedLog<TimelineEntry>
  /** The owner keys and origins that lead to it. */
  readonly claims: Array<readonly [Map<string, Cell>, string]>
  /** What it was last read as, until it changes. */
  read: NavGroup | undefined
}

const readCell = (cell: Cell): NavGroup => {
  cell.read ??= {
    id: cell.id,
    independent: cell.independent,
    verb: cell.verb,
    href: cell.href,
    by: cell.by,
    startAt: cell.startAt,
    endAt: cell.endAt,
    outcome: cell.outcome,
    outcomeLabel: cell.outcomeLabel,
    items: cell.rows.items,
  }
  return cell.read
}

/** The operations of a recording, kept up to date row by row. */
export interface Grouping {
  /** Adds the newest row. */
  readonly add: (entry: TimelineEntry) => void
  /** Takes out the oldest row: its group goes once it has none left. */
  readonly drop: (entry: TimelineEntry) => void
  /** How many groups have rows. */
  readonly count: () => number
  /** The groups, oldest first. */
  readonly all: () => ReadonlyArray<NavGroup>
  /** The groups, newest first, read one at a time. */
  readonly newestFirst: () => Generator<NavGroup>
  readonly byId: (id: string) => NavGroup | undefined
}

/** A late commit, draw or action result can arrive after another header. Keep
 * explicit owners, including server and client ids that both start at one.
 *
 * A row stays in the group it joined when older rows leave the recording, its
 * header included: the operation keeps its name, start and outcome. */
export const makeGrouping = (): Grouping => {
  const cells: Array<Cell> = []
  let first = 0
  let live = 0
  const owners = new Map<string, Cell>()
  const latest = new Map<string, Cell>()
  const cellOf = new Map<TimelineEntry, Cell>()
  const byId = new Map<string, Cell>()
  const claim = (index: Map<string, Cell>, key: string, cell: Cell) => {
    index.set(key, cell)
    cell.claims.push([index, key])
  }

  const open = (entry: TimelineEntry, { origin, key, independent }: Address) => {
    const header = entry.groupHeader ?? independent
    // A client's preparation samples can precede INITIAL. Carry those samples
    // into the navigation without consuming any preceding server trace.
    const session = Option.getOrUndefined(
      Option.filter(
        Option.fromUndefinedOr(latest.get(origin)),
        (group) => header?.verb === "INITIAL" && group.verb === "SESSION",
      ),
    )
    const fields = {
      id: `grp-${key}-${entry.seq}-${entry.at}`,
      independent: independent !== undefined,
      verb: header?.verb ?? "SESSION",
      href: header?.href ?? "/",
      by: header?.by,
      ...Option.match(Option.fromUndefinedOr(entry.groupHeader), {
        onSome: (): Result => ({ outcome: "muted", outcomeLabel: "in flight" }),
        onNone: (): Result => ({ outcome: "good", outcomeLabel: "ready" }),
      }),
    }
    const cell: Cell = Option.match(Option.fromUndefinedOr(session), {
      // The navigation takes the session's place, its rows and its times.
      onSome: (carried) => {
        byId.delete(carried.id)
        return Object.assign(carried, fields, { read: undefined })
      },
      onNone: () => {
        const made: Cell = {
          ...fields,
          startAt: entry.at,
          endAt: entry.at,
          rows: BoundedLog.empty(Infinity),
          claims: [],
          read: undefined,
        }
        cells.push(made)
        live++
        return made
      },
    })
    byId.set(cell.id, cell)
    claim(latest, origin, cell)
    return cell
  }

  const add = (entry: TimelineEntry) => {
    const target = address(entry.raw)
    const owner = owners.get(target.key)
    const cell = Option.match(Option.fromUndefinedOr(entry.groupHeader), {
      onSome: () => {
        const next = open(entry, target)
        claim(owners, target.key, next)
        return next
      },
      onNone: () => owner ?? latest.get(target.origin) ?? open(entry, target),
    })
    cell.rows = cell.rows.append([entry])
    cell.endAt = Math.max(cell.endAt, entry.at)
    // An orphan result can be shown in a session but must not close it.
    const result = (owner ?? target.independent) && target.result
    cell.outcome = result?.outcome ?? cell.outcome
    cell.outcomeLabel = result?.outcomeLabel ?? cell.outcomeLabel
    cell.read = undefined
    cellOf.set(entry, cell)
  }

  const forget = (cell: Cell) => {
    live--
    byId.delete(cell.id)
    for (const [index, key] of cell.claims) if (index.get(key) === cell) index.delete(key)
    while (first < cells.length && Arr.getUnsafe(cells, first).rows.size === 0) first++
    // Let go of the groups that left from the front once they outnumber those kept.
    if (first > Math.max(32, cells.length - first)) {
      cells.splice(0, first)
      first = 0
    }
  }

  const drop = (entry: TimelineEntry) => {
    const cell = cellOf.get(entry)
    if (cell === undefined) return
    cellOf.delete(entry)
    cell.rows = cell.rows.drop(1)
    cell.read = undefined
    if (cell.rows.size === 0) forget(cell)
  }

  const kept = function* (from: number, to: number, step: number) {
    for (let i = from; i !== to; i += step) {
      const cell = Arr.getUnsafe(cells, i)
      if (cell.rows.size > 0) yield readCell(cell)
    }
  }

  return {
    add,
    drop,
    count: () => live,
    all: () => Array.from(kept(first, cells.length, 1)),
    newestFirst: () => kept(cells.length - 1, first - 1, -1),
    byId: (id) => Option.getOrUndefined(Option.map(Option.fromUndefinedOr(byId.get(id)), readCell)),
  }
}

/** The groups of `entries`, read once. */
export const buildGroups = (entries: Iterable<TimelineEntry>): ReadonlyArray<NavGroup> => {
  const grouping = makeGrouping()
  for (const entry of entries) grouping.add(entry)
  return grouping.all()
}

/** Navigation links remain local to the selected recording. A commit can
 * survive its start in the retention window, so keep it addressable too. */
export const navigationGroups = (groups: ReadonlyArray<NavGroup>, focus: TimelineEntry | undefined) => {
  const navigations = groups.flatMap((group) => {
    const start = group.items.find((e) => e.groupHeader?.navId !== undefined)
    const end = group.items.find((e) => "_tag" in e.raw && e.raw._tag === "NavigationEnded")
    const id =
      start?.groupHeader?.navId ??
      Option.getOrUndefined(
        Option.map(
          Option.filter(Option.fromUndefinedOr(end?.raw), (e) => "_tag" in e && e._tag === "NavigationEnded"),
          (event) => event.navigation,
        ),
      )
    return Option.toArray(Option.map(Option.fromUndefinedOr(id), (navId) => ({ group, navId, start, end })))
  })
  const current = navigations.find((n) => focus && n.group.items.includes(focus)) ?? navigations.at(-1)
  const commit = Option.getOrUndefined(
    Option.filter(
      Option.fromUndefinedOr(current?.end),
      ({ raw }) => "_tag" in raw && raw._tag === "NavigationEnded" && raw.outcome === "committed",
    ),
  )
  return { navigations, current, commit }
}

/** Filters can hide the row that opened a group, never its time origin, outcome
 * or identity. Collapse start/end pairs before deciding which spans to show. */
/** A group and the rows of it the filters show. */
export type VisibleGroup = NavGroup & { readonly visible: ReadonlyArray<TimelineEntry> }

/** What the timeline's filters show of a group: the rows of the kinds shown that the
 * search finds, or all of them when the search names the group's address. */
export const showing = (
  kinds: ReadonlySet<Rows.Kind>,
  search: string,
  show: (entry: TimelineEntry) => boolean = () => true,
) => {
  const q = search.trim().toLowerCase()
  return (group: NavGroup): VisibleGroup => {
    const showGroup = !q || group.href.toLowerCase().includes(q)
    const visible = group.items.filter(
      (entry) => show(entry) && kinds.has(entry.row.kind) && (showGroup || matchesEntry(entry, q)),
    )
    return { ...group, visible }
  }
}

export const visibleGroups = (
  groups: ReadonlyArray<NavGroup>,
  kinds: ReadonlySet<Rows.Kind>,
  search: string,
  show: (entry: TimelineEntry) => boolean = () => true,
): ReadonlyArray<VisibleGroup> => groups.map(showing(kinds, search, show)).filter(({ visible }) => visible.length > 0)

/**
 * The latest `size` groups that show a row, oldest first, read from the newest back,
 * and how many earlier ones show rows but stay undrawn. With every row shown, the
 * earlier groups are counted without being read.
 */
export const latestVisible = (
  groups: { readonly count: () => number; readonly newestFirst: () => Iterable<NavGroup> },
  size: number,
  show: (group: NavGroup) => VisibleGroup,
  showsAll: boolean,
): { readonly shown: ReadonlyArray<VisibleGroup>; readonly hidden: number } => {
  const limit = Math.max(1, size)
  const shown: Array<VisibleGroup> = []
  let hidden = 0
  for (const group of groups.newestFirst()) {
    if (shown.length === limit && showsAll) return { shown: shown.reverse(), hidden: groups.count() - limit }
    const visible = show(group)
    if (visible.visible.length === 0) continue
    if (shown.length < limit) shown.push(visible)
    else hidden++
  }
  return { shown: shown.reverse(), hidden }
}
