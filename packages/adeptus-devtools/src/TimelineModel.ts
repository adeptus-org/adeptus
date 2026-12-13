import { Boolean as Bool, Option } from "effect"
import { Inspector } from "@adeptus/core"
import { journalEvents, type visibleGroups } from "./TimelineGroups"
import { rulerTicks, timelineTiming } from "./TimelineTiming"
import { traceBranches } from "./TraceBranches"

type TimelineOptions = {
  readonly spans: boolean
  readonly sharedScale: boolean
  readonly searching: boolean
  readonly collapsedGroups: ReadonlySet<string>
}

/** Separate search folds from the full timeline. Returning to the original
 * query restores the reader's place. Only record departures from defaults. */
export const timelineModel = (groups: ReturnType<typeof visibleGroups>, options: TimelineOptions) => {
  const { searching, collapsedGroups } = options
  const shared = groups.reduce((max, g) => Math.max(max, g.endAt - g.startAt), 0)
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
        const collapsed = Inspector.collapseSpans(raw)
        const branches = traceBranches(grp.id, collapsed.spans, grp.visible).map((branch) => {
          const compact = !searching && branch.compact
          // A new error or bottleneck must reveal a formerly compact run.
          const key = keyFor(`${branch.key}:${compact}`)
          return { ...branch, key, compact, closed: compact !== collapsedGroups.has(key) }
        })
        const scale = Bool.match(options.sharedScale, { onTrue: () => shared, onFalse: () => collapsed.totalMs })
        return Option.some({ branches, gaps: collapsed.gaps, scale, ticks: rulerTicks(scale) })
      },
    })
    return { grp, key, isCollapsed, trace, timing: timelineTiming(raw), hasSsr: raw.some((e) => e.origin === "server") }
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
