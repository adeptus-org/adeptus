import { Boolean as Bool, Effect, FiberSet, Option } from "effect"
import { constVoid } from "effect/Function"
import type { Inspector, Journal } from "effect-router"
import type * as Channel from "./Channel"
import type { Panel } from "./Panel"

type Feed = Pick<Channel.PopoutCallbacks, "onTabsChanged" | "onHistory" | "onEvent" | "onSnapshot">

/** BroadcastChannel delivers each event in a separate task. A microtask per
 * message would repaint the whole timeline between two application fibers.
 * Keep recording immediately, then publish a bounded batch to the UI. */
export const popoutFeed = Effect.fnUntraced(function*(
  panel: Pick<Panel, "event" | "replaceEvents" | "snapshot" | "setTabs">,
  initialTabId?: string,
) {
  const run = yield* FiberSet.makeRuntime<never>()
  let tab = initialTabId
  let tabs: Parameters<Feed["onTabsChanged"]> | undefined
  let snapshot: Inspector.RouterInspectionSnapshot | undefined
  let events: Array<Journal.RouterEvent> = []
  let history = false
  let scheduled: ReturnType<typeof run> | undefined
  const flush = Effect.sync(() => {
    scheduled = undefined
    for (const update of Option.toArray(Option.fromUndefinedOr(tabs))) panel.setTabs?.(...update)
    Bool.match(history, {
      onTrue: () => panel.replaceEvents?.(events),
      onFalse: () => events.forEach(event => panel.event(event)),
    })
    for (const latest of Option.toArray(Option.fromUndefinedOr(snapshot))) panel.snapshot(latest)
    events = []
    history = false
    snapshot = undefined
    tabs = undefined
  })
  const schedule = () => {
    // Throttle from the first message so a busy stream cannot starve the panel.
    scheduled ??= run(Effect.delay(flush, "50 millis"))
  }
  const replaceHistory = (list: ReadonlyArray<Journal.RouterEvent>, current: Inspector.RouterInspectionSnapshot | null) => {
    events = [...list]
    history = true
    snapshot = current ?? undefined
  }
  return {
    onTabsChanged: (...next) => {
      Bool.match(next[1] === tab, { onTrue: constVoid, onFalse: () => replaceHistory([], null) })
      tab = next[1]
      tabs = next
      schedule()
    },
    onHistory: (list, current) => {
      replaceHistory(list, current)
      schedule()
    },
    onEvent: event => {
      events.push(event)
      schedule()
    },
    onSnapshot: current => {
      snapshot = current
      schedule()
    },
  } satisfies Feed
})
