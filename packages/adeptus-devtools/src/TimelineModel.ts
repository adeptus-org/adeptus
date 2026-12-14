import { Boolean as Bool, Iterable, Match, Number as Num, Option } from "effect"
import type { Journal } from "@adeptus/core"
import { collapseSpans } from "./Trace"
import { journalEvents, type visibleGroups } from "./TimelineGroups"
import { rulerTicks, timelineTiming } from "./TimelineTiming"
import { traceBranches } from "./TraceBranches"

type TimelineOptions = {
  readonly spans: boolean
  readonly sharedScale: boolean
  readonly searching: boolean
  readonly collapsedGroups: ReadonlySet<string>
}

const windowMessages = Match.type<Journal.RouterEvent>().pipe(
  Match.when({ _tag: "TransportRecorded", phase: "activity" }, ({ messages }) => Option.fromUndefinedOr(messages)),
  Match.orElse(() => Option.none<number>()),
)

// Filters change the visible rows, not the retained channel total. A channel
// without a measured window has no count yet, even while it is open.
const messageSum = Option.makeReducer(Num.ReducerSum)

/** How many of the latest operations the timeline draws at first, and adds at a time. */
export const timelineWindow = 50

/** The latest `size` groups, and how many earlier ones stay undrawn: a long session
 * keeps a bounded timeline instead of one that grows with every navigation. */
export const latestGroups = <A>(groups: ReadonlyArray<A>, size: number) => {
  const hidden = Math.max(0, groups.length - Math.max(1, size))
  return { shown: groups.slice(hidden), hidden }
}

/** Separate search folds from the full timeline. Returning to the original
 * query restores the reader's place. Only record departures from defaults. */
export const timelineModel = (groups: ReturnType<typeof visibleGroups>, options: TimelineOptions) => {
  const { searching, collapsedGroups } = options
  const shared = groups.filter((group) => !group.independent).reduce((max, g) => Math.max(max, g.endAt - g.startAt), 0)
  const keyFor = Bool.match(searching, {
    onTrue: () => (key: string) => `search:${key}`,
    onFalse: () => (key: string) => key,
  })
  const traces = groups.map((grp) => {
    const raw = journalEvents(grp.items)
    const key = keyFor(grp.id)
    const isCollapsed = collapsedGroups.has(key)
    const trace = Bool.match(!isCollapsed && options.spans, {
      onFalse: Option.none,
      onTrue: () => {
        const collapsed = collapseSpans(raw)
        const branches = traceBranches(grp.id, collapsed.spans, grp.visible).map((branch) => {
          const compact = !searching && branch.compact
          // A new error or bottleneck must reveal a formerly compact run.
          const key = keyFor(`${branch.key}:${compact}`)
          return { ...branch, key, compact, closed: compact !== collapsedGroups.has(key) }
        })
        const scale = Bool.match(options.sharedScale && !grp.independent, { onTrue: () => shared, onFalse: () => collapsed.totalMs })
        return Option.some({ branches, gaps: collapsed.gaps, scale, ticks: rulerTicks(scale) })
      },
    })
    const messages = Bool.match(grp.independent, {
      onTrue: () => messageSum.combineAll(Iterable.map(raw, windowMessages)),
      onFalse: () => messageSum.initialValue,
    })
    return { grp, key, isCollapsed, trace, messages, timing: timelineTiming(raw), hasSsr: raw.some((e) => e.origin === "server") }
  })
  const headers = traces.flatMap(({ trace }) =>
    Option.toArray(trace).flatMap((t) => t.branches.filter((b) => b.hasHeader)),
  )
  const fold = headers.some((b) => !b.closed)
  const toggleAll = (current: ReadonlySet<string>): ReadonlySet<string> => {
    const next = new Set(current)
    for (const { key, compact } of headers) {
      Bool.match(fold !== compact, { onTrue: () => next.add(key), onFalse: () => next.delete(key) })
    }
    return next
  }
  return { traces, canFold: headers.length > 0, fold, toggleAll }
}
